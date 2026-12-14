import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aLead, aTag, aUser, anEstimateItem, anOrder } from '#shared/testing/builders/index.ts'
import { aRefinerOrder, anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'
import * as images from '#db/media/images/repo.ts'
import * as lotImages from '#db/inventory/lot-images/repo.ts'
import * as itemImages from '#db/leads/estimate-item-images/repo.ts'

// Ruling 155: a stored image is reached through what it hangs off. An employee
// reads one they uploaded, or one on a lot of an order assigned to them; they
// link to their own lot or lead item only an image they uploaded. An owner
// reads and lists all of them.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const LOCK = [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS]

const anImage = (c: PoolClient, user_id: string, filename: string) =>
  images.create(
    {
      user_id,
      bucket: 'test-bucket',
      path: `${user_id}/`,
      filename,
      mime_type: 'image/jpeg',
    },
    c
  )

// Two employees, each with a customer and a purchase order holding one lot.
// The customers' photos sit on those lots; the employee's own upload sits on
// nothing.
async function world(c: PoolClient) {
  const me = await anEmployee(c)
  const other = await anEmployee(c)
  const owner = await anOwner(c)
  const mineCustomer = await aUser(c)
  const theirCustomer = await aUser(c)
  await assignTo(c, 'auth.users', mineCustomer.id, me.id)
  await assignTo(c, 'auth.users', theirCustomer.id, other.id)
  const mineOrder = await anOrder(c, mineCustomer, { direction: 'purchase' }).withLots(1)
  const theirOrder = await anOrder(c, theirCustomer, { direction: 'purchase' }).withLots(1)
  await assignTo(c, 'orders.orders', mineOrder.id, me.id)
  await assignTo(c, 'orders.orders', theirOrder.id, other.id)
  const mineLot = mineOrder.lots[0]!.lot_id
  const theirLot = theirOrder.lots[0]!.lot_id
  const onMine = await anImage(c, mineCustomer.id, 'on-my-order.jpg')
  const onTheirs = await anImage(c, theirCustomer.id, 'on-their-order.jpg')
  await lotImages.create(mineLot, onMine.id, c)
  await lotImages.create(theirLot, onTheirs.id, c)
  const upload = await anImage(c, me.id, 'my-upload.jpg')
  const strangers = await anImage(c, theirCustomer.id, 'stranger.jpg')
  return { me, other, owner, mineLot, theirLot, onMine, onTheirs, upload, strangers }
}

test('the list of every stored image is the owner’s; an employee is refused', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, owner, onTheirs } = await world(c)
      await as(
        me,
        async () => {
          const res = await request(app).get('/api/images')
          assert.equal(res.status, 403, `an employee answered ${res.status}`)
          assert.ok(
            !JSON.stringify(res.body).includes('on-their-order'),
            'the refusal lists images'
          )
        },
        'employee'
      )
      await as(
        owner,
        async () => {
          const res = await request(app).get('/api/images')
          assert.equal(res.status, 200, res.text)
          assert.ok(
            (res.body as { id: string }[]).some((row) => row.id === onTheirs.id),
            'the owner list is missing an image'
          )
        },
        'owner'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test("an employee does not read the url of an image on a colleague's lot or of a stranger's upload", async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, onTheirs, strangers } = await world(c)
      await as(
        me,
        async () => {
          for (const image of [onTheirs, strangers]) {
            const res = await request(app).get(`/api/images/${image.id}/url`)
            assert.ok([403, 404].includes(res.status), `${image.filename} answered ${res.status}`)
            assert.ok(
              !JSON.stringify(res.body).includes(image.filename),
              `the answer for ${image.filename} carries a url`
            )
          }
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test('an employee reads the url of their own upload and of an image on a lot of an order assigned to them; an owner reads any', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, owner, onMine, onTheirs, upload } = await world(c)
      await as(
        me,
        async () => {
          for (const image of [upload, onMine]) {
            const res = await request(app).get(`/api/images/${image.id}/url`)
            assert.equal(res.status, 200, `${image.filename} answered ${res.status}`)
            assert.match(res.body, new RegExp(image.filename.replace('.', '\\.')))
          }
        },
        'employee'
      )
      await as(
        owner,
        async () => {
          const res = await request(app).get(`/api/images/${onTheirs.id}/url`)
          assert.equal(res.status, 200, res.text)
        },
        'owner'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test("an employee does not link a colleague's image to their own lot", async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, mineLot, onTheirs, upload } = await world(c)
      const linked = async (image_id: string) =>
        (
          await c.query(`SELECT 1 FROM inventory.lot_images WHERE lot_id = $1 AND image_id = $2`, [
            mineLot,
            image_id,
          ])
        ).rows.length
      await as(
        me,
        async () => {
          const refused = await request(app)
            .post(`/api/lots/${mineLot}/images`)
            .send({ image_id: onTheirs.id })
          assert.equal(refused.status, 403, `a colleague's image answered ${refused.status}`)
          assert.equal(await linked(onTheirs.id), 0, 'the image was linked anyway')

          const own = await request(app)
            .post(`/api/lots/${mineLot}/images`)
            .send({ image_id: upload.id })
          assert.equal(own.status, 201, `their own upload answered ${own.status}: ${own.text}`)
          assert.equal(await linked(upload.id), 1)
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test("an employee does not link a colleague's image to an estimate item of their own lead", async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, onTheirs, upload } = await world(c)
      const lead = await aLead(c, { assigned_to_id: me.id, phone: '5125550181' })
      const item = await anEstimateItem(c, lead.id)
      const path = `/api/leads/${lead.id}/estimate/items/${item.id}/images`
      const linked = async (image_id: string) =>
        (
          await c.query(
            `SELECT 1 FROM leads.estimate_item_images WHERE estimate_item_id = $1 AND image_id = $2`,
            [item.id, image_id]
          )
        ).rows.length
      await as(
        me,
        async () => {
          const refused = await request(app).post(path).send({ image_id: onTheirs.id })
          assert.equal(refused.status, 403, `a colleague's image answered ${refused.status}`)
          assert.equal(await linked(onTheirs.id), 0, 'the image was linked anyway')

          const own = await request(app).post(path).send({ image_id: upload.id })
          assert.equal(own.status, 201, `their own upload answered ${own.status}: ${own.text}`)
          assert.equal(await linked(upload.id), 1)
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

// Rule 6 of round 4: each place an image can hang off is read through the
// subject that holds it. One allow and one refuse per place: the lot's own
// image, a lot held by a refiner order, an estimate item (its lead) and a text
// message (its customer, or the lead with the same number).
const urlOf = (image_id: string) => request(app).get(`/api/images/${image_id}/url`)

const assertRead = async (image: { id: string; filename: string }, what: string) => {
  const res = await urlOf(image.id)
  assert.equal(res.status, 200, `${what} answered ${res.status}: ${res.text}`)
  assert.match(res.body, new RegExp(image.filename.replace('.', '\\.')), `${what} gave no url`)
}

const assertRefused = async (image: { id: string; filename: string }, what: string) => {
  const res = await urlOf(image.id)
  assert.equal(res.status, 403, `${what} answered ${res.status}`)
  assert.ok(!JSON.stringify(res.body).includes(image.filename), `${what} carries a url`)
}

test("an employee reads the image a lot carries as its own on an order assigned to them, and is refused it on a colleague's order", async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, mineLot, theirLot } = await world(c)
      const customer = await aUser(c)
      const photoOfMine = await anImage(c, customer.id, 'lot-face-mine.jpg')
      const photoOfTheirs = await anImage(c, customer.id, 'lot-face-theirs.jpg')
      await c.query(`UPDATE inventory.lots SET image_id = $2 WHERE id = $1`, [
        mineLot,
        photoOfMine.id,
      ])
      await c.query(`UPDATE inventory.lots SET image_id = $2 WHERE id = $1`, [
        theirLot,
        photoOfTheirs.id,
      ])
      await as(
        me,
        async () => {
          await assertRead(photoOfMine, 'the face of a lot on my order')
          await assertRefused(photoOfTheirs, "the face of a lot on a colleague's order")
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

const aLotOnNoOrder = async (c: PoolClient): Promise<string> =>
  (
    await c.query<{ id: string }>(
      `INSERT INTO inventory.lots (metal_id, pre_melt, purity, quantity, unit)
       VALUES ('Gold', 1, 1, 1, 't oz') RETURNING id`
    )
  ).rows[0]!.id

test("an employee reads the image of a lot on a refiner order assigned to them, and is refused it on a colleague's or on nobody's", async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, other } = await world(c)
      const customer = await aUser(c)
      const held = async (assignee: string | null, filename: string) => {
        const refinerOrder = await aRefinerOrder(c, assignee)
        const lot = await aLotOnNoOrder(c)
        await c.query(`INSERT INTO refining.lots (refining_order_id, lot_id) VALUES ($1, $2)`, [
          refinerOrder.id,
          lot,
        ])
        const image = await anImage(c, customer.id, filename)
        await lotImages.create(lot, image.id, c)
        return image
      }
      const mine = await held(me.id, 'refiner-mine.jpg')
      const theirs = await held(other.id, 'refiner-theirs.jpg')
      const nobodys = await held(null, 'refiner-nobodys.jpg')
      await as(
        me,
        async () => {
          await assertRead(mine, 'an image on a lot of my refiner order')
          await assertRefused(theirs, "an image on a lot of a colleague's refiner order")
          await assertRefused(nobodys, 'an image on a lot of an unassigned refiner order')
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test("an employee reads the image of an estimate item of a lead assigned to them, and is refused it on a colleague's lead or an unassigned one", async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, other } = await world(c)
      const customer = await aUser(c)
      const onItemOf = async (assignee: string | null, phone: string, filename: string) => {
        const lead = await aLead(c, { assigned_to_id: assignee, phone })
        const item = await anEstimateItem(c, lead.id)
        const image = await anImage(c, customer.id, filename)
        await itemImages.create(item.id, image.id, c)
        return image
      }
      const mine = await onItemOf(me.id, '5125550231', 'item-mine.jpg')
      const theirs = await onItemOf(other.id, '5125550232', 'item-theirs.jpg')
      const nobodys = await onItemOf(null, '5125550233', 'item-nobodys.jpg')
      await as(
        me,
        async () => {
          await assertRead(mine, 'an image on an item of my lead')
          await assertRefused(theirs, "an image on an item of a colleague's lead")
          await assertRefused(nobodys, 'an image on an item of an unassigned lead')
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test("an employee reads the image of a text of a customer or a lead assigned to them, and is refused it for a colleague's, or for a customer nobody holds whose number matches their lead", async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, other } = await world(c)
      const sender = await aUser(c)
      const text = async (from: string, user_id: string | null, filename: string) => {
        const message = (
          await c.query<{ id: string }>(
            `INSERT INTO crm.sms_messages
                  (direction, provider, provider_sid, from_number, to_number, body, status, user_id)
           VALUES ('inbound', 'twilio', $1, $2, '+15125550000', 'a photo', 'received', $3)
           RETURNING id`,
            [`SM${aTag()}`, from, user_id]
          )
        ).rows[0]!.id
        const image = await anImage(c, sender.id, filename)
        await c.query(
          `INSERT INTO crm.sms_message_images (message_id, image_id, sort_order) VALUES ($1, $2, 0)`,
          [message, image.id]
        )
        return image
      }
      const mineCustomer = await aUser(c)
      await assignTo(c, 'auth.users', mineCustomer.id, me.id)
      const theirCustomer = await aUser(c)
      await assignTo(c, 'auth.users', theirCustomer.id, other.id)
      const unheldCustomer = await aUser(c)
      await aLead(c, { assigned_to_id: me.id, phone: '5125550241' })
      await aLead(c, { assigned_to_id: other.id, phone: '5125550242' })

      const ofMyCustomer = await text('+15125550243', mineCustomer.id, 'text-my-customer.jpg')
      const ofMyLead = await text('+15125550241', null, 'text-my-lead.jpg')
      const ofTheirCustomer = await text(
        '+15125550244',
        theirCustomer.id,
        'text-their-customer.jpg'
      )
      const ofTheirLead = await text('+15125550242', null, 'text-their-lead.jpg')
      const ofUnheldCustomer = await text(
        '+15125550241',
        unheldCustomer.id,
        'text-unheld-customer.jpg'
      )
      await as(
        me,
        async () => {
          await assertRead(ofMyCustomer, 'an image on a text of my customer')
          await assertRead(ofMyLead, 'an image on a text of my lead')
          await assertRefused(ofTheirCustomer, "an image on a text of a colleague's customer")
          await assertRefused(ofTheirLead, "an image on a text of a colleague's lead")
          await assertRefused(
            ofUnheldCustomer,
            'an image on a text of a customer nobody holds, with the number of my lead'
          )
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

// Rule 1 of round 4, for the image routes: the hyphenated form in either case
// is the same image; any other spelling is refused before the handler.
test('an image named in upper case is the same image; any other spelling is refused with 400', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, onMine, onTheirs, upload, strangers } = await world(c)
      await as(
        me,
        async () => {
          for (const image of [upload, onMine]) {
            const res = await urlOf(image.id.toUpperCase())
            assert.equal(res.status, 200, `${image.filename} in upper case answered ${res.status}`)
          }
          for (const image of [onTheirs, strangers]) {
            const res = await urlOf(image.id.toUpperCase())
            assert.equal(res.status, 403, `${image.filename} in upper case answered ${res.status}`)
            assert.ok(
              !JSON.stringify(res.body).includes(image.filename),
              'the refusal carries a url'
            )
          }
          for (const image of [upload, onMine, onTheirs, strangers]) {
            for (const spelling of [image.id.replace(/-/g, ''), `%7B${image.id}%7D`]) {
              const res = await urlOf(spelling)
              assert.equal(res.status, 400, `${spelling} answered ${res.status}`)
              assert.ok(
                !JSON.stringify(res.body).includes(image.filename),
                'the answer carries a url'
              )
            }
          }
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test('an image linked to a lot or an estimate item is named in upper case as the same image; any other spelling is refused with 400', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, mineLot, onTheirs, upload } = await world(c)
      const lead = await aLead(c, { assigned_to_id: me.id, phone: '5125550251' })
      const item = await anEstimateItem(c, lead.id)
      const lotLinked = async (image_id: string) =>
        (
          await c.query(`SELECT 1 FROM inventory.lot_images WHERE lot_id = $1 AND image_id = $2`, [
            mineLot,
            image_id,
          ])
        ).rows.length
      const itemLinked = async (image_id: string) =>
        (
          await c.query(
            `SELECT 1 FROM leads.estimate_item_images WHERE estimate_item_id = $1 AND image_id = $2`,
            [item.id, image_id]
          )
        ).rows.length
      const targets: [string, string, (image_id: string) => Promise<number>][] = [
        ['a lot', `/api/lots/${mineLot}/images`, lotLinked],
        ['an estimate item', `/api/leads/${lead.id}/estimate/items/${item.id}/images`, itemLinked],
      ]
      await as(
        me,
        async () => {
          for (const [what, path, linked] of targets) {
            for (const spelling of [
              onTheirs.id.toUpperCase(),
              onTheirs.id.replace(/-/g, ''),
              `{${onTheirs.id}}`,
            ]) {
              const refused = await request(app).post(path).send({ image_id: spelling })
              const expected = spelling === onTheirs.id.toUpperCase() ? 403 : 400
              assert.equal(
                refused.status,
                expected,
                `${what}, ${spelling} answered ${refused.status}`
              )
              assert.equal(await linked(onTheirs.id), 0, `${what}: ${spelling} was linked anyway`)
            }
            const own = await request(app).post(path).send({ image_id: upload.id.toUpperCase() })
            assert.equal(
              own.status,
              201,
              `${what}: my own upload in upper case answered ${own.status}`
            )
            assert.equal(await linked(upload.id), 1, `${what}: my own upload was not linked`)
            const odd = await request(app)
              .post(path)
              .send({ image_id: upload.id.replace(/-/g, '') })
            assert.equal(
              odd.status,
              400,
              `${what}: my own upload with no hyphens answered ${odd.status}`
            )
          }
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})
