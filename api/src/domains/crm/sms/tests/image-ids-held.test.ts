import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import * as fake from '#providers/twilio/fake.ts'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aLead, aTag, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'
import * as images from '#db/media/images/repo.ts'
import * as lotImages from '#db/inventory/lot-images/repo.ts'

// Each item of image_ids on POST /api/sms is judged like an image id in a link
// route: an employee sends their own upload, or an image on a subject assigned
// to them. Any other image answers 403 and the whole request is refused: no
// text is stored, no image is linked, the provider (the recording fake; no live
// call) is given nothing, and the employee still cannot read that image's url
// afterwards. An owner's answers do not change.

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

let numbers = 0
const aPhone = (): string =>
  `+1512557${String((numbers += 1) * 41 + Math.floor(Math.random() * 30))
    .padStart(4, '0')
    .slice(-4)}`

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

// An employee with a lead and a customer who has an order; a colleague with a
// customer and an order. Photos: the employee's own upload, one on a lot of
// the employee's order, one on a lot of the colleague's order, and one that
// hangs on nothing and is the colleague's customer's.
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
  const onMine = await anImage(c, mineCustomer.id, 'on-my-order.jpg')
  const onTheirs = await anImage(c, theirCustomer.id, 'on-their-order.jpg')
  await lotImages.create(mineOrder.lots[0]!.lot_id, onMine.id, c)
  await lotImages.create(theirOrder.lots[0]!.lot_id, onTheirs.id, c)
  return {
    me,
    owner,
    lead: await aLead(c, { assigned_to_id: me.id, phone: aPhone() }),
    upload: await anImage(c, me.id, 'my-upload.jpg'),
    onMine,
    onTheirs,
    unlinked: await anImage(c, theirCustomer.id, 'on-nothing.jpg'),
  }
}
type World = Awaited<ReturnType<typeof world>>

const textsTo = async (c: PoolClient, phone: string): Promise<number> =>
  (
    await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM crm.sms_messages WHERE to_number = $1`,
      [phone]
    )
  ).rows[0]!.n

const linksOf = async (c: PoolClient, image_ids: string[]): Promise<number> =>
  (
    await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM crm.sms_message_images WHERE image_id = ANY($1::uuid[])`,
      [image_ids]
    )
  ).rows[0]!.n

const urlStatus = async (image_id: string): Promise<number> =>
  (await request(app).get(`/api/images/${image_id}/url`)).status

const send = (w: World, image_ids: string[]) =>
  request(app).post('/api/sms').send({ lead_id: w.lead.id, body: 'the photos', image_ids })

test("an employee sending an image that is not theirs answers 403; no text, no link, nothing sent, and the image's url stays closed", async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.me,
      async () => {
        for (const [what, image] of [
          ["a photo on a colleague's lot", w.onTheirs],
          ['a photo that hangs on nothing', w.unlinked],
        ] as const) {
          const sentBefore = fake.sent().length
          assert.equal(await urlStatus(image.id), 403, `${what}: its url was open before`)
          const res = await send(w, [image.id])
          assert.equal(res.status, 403, `${what} answered ${res.status}: ${res.text.slice(0, 120)}`)
          assert.equal(await textsTo(c, w.lead.phone!), 0, `${what}: a text was stored`)
          assert.equal(await linksOf(c, [image.id]), 0, `${what}: an image link was written`)
          assert.equal(fake.sent().length, sentBefore, `${what}: the provider was given a message`)
          assert.equal(await urlStatus(image.id), 403, `${what}: its url opened after the request`)
        }
      },
      'employee'
    )
  })
})

test('a list is judged item by item: a second item that fails refuses the whole request', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const all = [w.upload.id, w.onMine.id, w.onTheirs.id]
    const linksBefore = await linksOf(c, all)
    await as(
      w.me,
      async () => {
        for (const list of [
          [w.upload.id, w.onTheirs.id],
          [w.onTheirs.id, w.upload.id],
          [w.upload.id, w.onMine.id, w.onTheirs.id],
        ]) {
          const sentBefore = fake.sent().length
          const res = await send(w, list)
          assert.equal(
            res.status,
            403,
            `a list of ${list.length} answered ${res.status}: ${res.text.slice(0, 120)}`
          )
          assert.equal(await textsTo(c, w.lead.phone!), 0, 'a text was stored')
          assert.equal(await linksOf(c, all), linksBefore, 'an image link was written')
          assert.equal(fake.sent().length, sentBefore, 'the provider was given a message')
        }
        assert.equal(await urlStatus(w.onTheirs.id), 403, "the colleague's photo url opened")
      },
      'employee'
    )
  })
})

test('an employee sending their own upload and an image on a subject assigned to them sends both, as before', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.me,
      async () => {
        const res = await send(w, [w.upload.id, w.onMine.id])
        assert.equal(res.status, 201, `answered ${res.status}: ${res.text.slice(0, 120)}`)
        assert.deepEqual(res.body.image_ids, [w.upload.id, w.onMine.id])
        assert.equal(await textsTo(c, w.lead.phone!), 1)
        assert.equal(await linksOf(c, [w.upload.id, w.onMine.id]), 2)
        const out = fake.lastMessageTo(w.lead.phone!)
        assert.ok(out, 'nothing reached the provider')
        assert.equal(out.media.length, 2, 'the provider was not given both images')
      },
      'employee'
    )
  })
})

test("an owner sending a colleague's customer's photo sends it, as before", async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.owner,
      async () => {
        const res = await send(w, [w.onTheirs.id])
        assert.equal(res.status, 201, `the owner answered ${res.status}: ${res.text.slice(0, 120)}`)
        assert.deepEqual(res.body.image_ids, [w.onTheirs.id])
        assert.equal(fake.lastMessageTo(w.lead.phone!)?.media.length, 1)
      },
      'owner'
    )
  })
})
