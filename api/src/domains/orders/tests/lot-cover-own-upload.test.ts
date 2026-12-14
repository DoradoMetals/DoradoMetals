import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aTag, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'
import * as images from '#db/media/images/repo.ts'
import * as lotImages from '#db/inventory/lot-images/repo.ts'
import * as assignments from '#db/crm/assignments/repo.ts'

// The image_id of PATCH /api/orders/lots/:id is judged like the image_id of
// POST /api/lots/:id/images: an employee names only an image they uploaded.
// Any other image answers 403, the lot's cover and its set of images do not
// change, and the employee still cannot read that image's url afterwards. An
// owner's answers do not change.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS],
  })

const anImage = (c: PoolClient, user_id: string, filename: string) =>
  images.create(
    {
      user_id,
      bucket: 'test-bucket',
      path: `${user_id}/`,
      filename: `${aTag()}-${filename}`,
      mime_type: 'image/jpeg',
    },
    c
  )

// An employee with a customer and a purchase order holding one lot; a
// colleague with a customer whose photo hangs on the colleague's lot; a photo
// that hangs on nothing; the employee's own upload; an owner.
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
  const onTheirs = await anImage(c, theirCustomer.id, 'on-their-order.jpg')
  await lotImages.create(theirOrder.lots[0]!.lot_id, onTheirs.id, c)
  return {
    me,
    owner,
    link: mineOrder.lots[0]!.id,
    lot: mineOrder.lots[0]!.lot_id,
    onTheirs,
    unlinked: await anImage(c, theirCustomer.id, 'on-nothing.jpg'),
    upload: await anImage(c, me.id, 'my-upload.jpg'),
  }
}

const coverOf = async (c: PoolClient, lot_id: string): Promise<string | null> =>
  (
    await c.query<{ image_id: string | null }>(
      `SELECT image_id FROM inventory.lots WHERE id = $1`,
      [lot_id]
    )
  ).rows[0]!.image_id

const linksOf = async (c: PoolClient, lot_id: string): Promise<string[]> =>
  (
    await c.query<{ image_id: string }>(
      `SELECT image_id FROM inventory.lot_images WHERE lot_id = $1 ORDER BY sort_order, image_id`,
      [lot_id]
    )
  ).rows.map((row) => row.image_id)

const urlStatus = async (image_id: string): Promise<number> =>
  (await request(app).get(`/api/images/${image_id}/url`)).status

const setCover = (link: string, image_id: string) =>
  request(app).patch(`/api/orders/lots/${link}`).send({ image_id })

test("an employee setting the cover to an image that is not their own upload answers 403; the lot is unchanged and the image's url stays closed", async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const coverBefore = await coverOf(c, w.lot)
    const linksBefore = await linksOf(c, w.lot)
    await as(
      w.me,
      async () => {
        for (const [what, image] of [
          ["a photo on a colleague's lot", w.onTheirs],
          ['a photo that hangs on nothing', w.unlinked],
        ] as const) {
          assert.equal(await urlStatus(image.id), 403, `${what}: its url was open before`)
          const res = await setCover(w.link, image.id)
          assert.equal(res.status, 403, `${what} answered ${res.status}: ${res.text.slice(0, 120)}`)
          assert.equal(await coverOf(c, w.lot), coverBefore, `${what}: the cover changed`)
          assert.deepEqual(await linksOf(c, w.lot), linksBefore, `${what}: a link row was written`)
          assert.equal(await urlStatus(image.id), 403, `${what}: its url opened after the request`)
        }
      },
      'employee'
    )
  })
})

test('an employee setting the cover to their own upload answers 200; the cover and the link are written', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.me,
      async () => {
        const res = await setCover(w.link, w.upload.id)
        assert.equal(
          res.status,
          200,
          `their own upload answered ${res.status}: ${res.text.slice(0, 120)}`
        )
        assert.equal(await coverOf(c, w.lot), w.upload.id)
        assert.deepEqual(await linksOf(c, w.lot), [w.upload.id])
        assert.equal(await urlStatus(w.upload.id), 200)
      },
      'employee'
    )
  })
})

test("an owner setting the cover to a colleague's customer's photo answers 200 as before", async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.owner,
      async () => {
        const res = await setCover(w.link, w.onTheirs.id)
        assert.equal(res.status, 200, `the owner answered ${res.status}: ${res.text.slice(0, 120)}`)
        assert.equal(await coverOf(c, w.lot), w.onTheirs.id)
        assert.ok((await linksOf(c, w.lot)).includes(w.onTheirs.id), 'the link was not written')
      },
      'owner'
    )
  })
})

// An employee with a customer and an order of two lots. A photo of that
// customer hangs on lot 1; the customer uploaded it, or a colleague did, and
// the employee did not. The employee reaches the photo through their own
// order, and names it as the cover of lot 2.
async function twoLots(c: PoolClient, uploadedBy: 'customer' | 'colleague') {
  const me = await anEmployee(c)
  const colleague = await anEmployee(c)
  const customer = await aUser(c)
  await assignTo(c, 'auth.users', customer.id, me.id)
  const order = await anOrder(c, customer, { direction: 'purchase' }).withLots(2)
  await assignTo(c, 'orders.orders', order.id, me.id)
  const photo = await anImage(
    c,
    uploadedBy === 'customer' ? customer.id : colleague.id,
    'on-lot-one.jpg'
  )
  await lotImages.create(order.lots[0]!.lot_id, photo.id, c)
  return { me, photo, link: order.lots[1]!.id, lot: order.lots[1]!.lot_id }
}

for (const uploadedBy of ['customer', 'colleague'] as const) {
  test(`an employee setting the cover of lot 2 to their customer's photo on lot 1, uploaded by ${uploadedBy === 'customer' ? 'the customer' : 'a colleague'}, answers 403; lot 2 is unchanged`, async () => {
    await inWorld(async (c) => {
      const w = await twoLots(c, uploadedBy)
      const coverBefore = await coverOf(c, w.lot)
      const linksBefore = await linksOf(c, w.lot)
      await as(
        w.me,
        async () => {
          // The photo is held through the employee's own order. A guard that
          // judged a held image, in place of an own upload, would let this
          // request through, so this answer is the own-upload rule alone.
          assert.equal(await assignments.imageHeldBy(w.photo.id, w.me.id, c), true)
          assert.equal(await urlStatus(w.photo.id), 200, 'the photo url is closed to the employee')
          const res = await setCover(w.link, w.photo.id)
          assert.equal(res.status, 403, `answered ${res.status}: ${res.text.slice(0, 120)}`)
          assert.equal(await coverOf(c, w.lot), coverBefore, 'the cover of lot 2 changed')
          assert.deepEqual(await linksOf(c, w.lot), linksBefore, 'a link row was written')
          assert.equal(await urlStatus(w.photo.id), 200, 'the request changed who reads the url')
        },
        'employee'
      )
    })
  })
}
