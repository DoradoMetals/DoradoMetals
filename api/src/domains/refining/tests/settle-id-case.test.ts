import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser, anOrder } from '#shared/testing/builders/index.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inRefining = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS })

async function aSentOrderOfTwoLots(c: PoolClient) {
  const incoming = await anOrder(c, await aUser(c), { direction: 'purchase' })
    .withArrival()
    .withLots(2)
  const {
    rows: [refiner],
  } = await c.query<{ id: string }>('SELECT id FROM refiners.refiners ORDER BY id LIMIT 1')
  assert.ok(refiner, 'the test database has no refiner')
  const opened = await request(app)
    .post('/api/refining/orders')
    .send({ refiner_id: refiner.id, direction: 'sell' })
  assert.equal(opened.status, 201, opened.text)
  const assigned = await request(app)
    .post(`/api/refining/orders/${opened.body.id}/lots`)
    .send({ lot_ids: incoming.lots.map((line) => line.lot_id) })
  assert.equal(assigned.status, 201, assigned.text)
  const sent = await request(app).post(`/api/refining/orders/${opened.body.id}/send`)
  assert.equal(sent.status, 200, sent.text)
  const lot_ids: string[] = assigned.body.map((link: { lot_id: string }) => link.lot_id)
  return { id: opened.body.id as string, lot_ids }
}

const settle = (order_id: string, lot_id: string) =>
  request(app)
    .post(`/api/refining/orders/${order_id}/settle`)
    .send({ lots: [{ lot_id }] })

const settledAt = async (c: PoolClient, lot_id: string) =>
  (
    await c.query<{ settled_at: string | null }>(
      `SELECT settled_at::text AS settled_at FROM inventory.lots WHERE id = $1`,
      [lot_id]
    )
  ).rows[0]!.settled_at

test('a settlement settles a lot named by an id in upper case', async () => {
  await inRefining(async (c) => {
    await asAdmin(TEST_ACTOR, async () => {
      const order = await aSentOrderOfTwoLots(c)
      const upper = order.lot_ids[0]!.toUpperCase()
      assert.notEqual(upper, order.lot_ids[0], 'the fixture id has no letter to change')

      const res = await settle(order.id, upper)

      assert.equal(res.status, 200, `answered ${res.status}: ${res.text}`)
      assert.notEqual(await settledAt(c, order.lot_ids[0]!), null, 'the lot was not settled')
      assert.equal(await settledAt(c, order.lot_ids[1]!), null, 'the other lot was settled')
    })
  })
})

test('a lot that is settled already is refused with 409 when it is named again', async () => {
  await inRefining(async (c) => {
    await asAdmin(TEST_ACTOR, async () => {
      const order = await aSentOrderOfTwoLots(c)
      const first = await settle(order.id, order.lot_ids[0]!)
      assert.equal(first.status, 200, first.text)
      const stamp = await settledAt(c, order.lot_ids[0]!)

      const again = await settle(order.id, order.lot_ids[0]!)

      assert.equal(again.status, 409, `answered ${again.status}: ${again.text}`)
      assert.equal(await settledAt(c, order.lot_ids[0]!), stamp, 'the settlement was rewritten')
    })
  })
})

test('a lot that is settled already is refused with 409 when it is named in upper case', async () => {
  await inRefining(async (c) => {
    await asAdmin(TEST_ACTOR, async () => {
      const order = await aSentOrderOfTwoLots(c)
      const first = await settle(order.id, order.lot_ids[0]!)
      assert.equal(first.status, 200, first.text)
      const stamp = await settledAt(c, order.lot_ids[0]!)

      const again = await settle(order.id, order.lot_ids[0]!.toUpperCase())

      assert.equal(again.status, 409, `answered ${again.status}: ${again.text}`)
      assert.equal(await settledAt(c, order.lot_ids[0]!), stamp, 'the settlement was rewritten')
    })
  })
})

test('a lot that is not on the order is refused with 422 and nothing is settled', async () => {
  await inRefining(async (c) => {
    await asAdmin(TEST_ACTOR, async () => {
      const order = await aSentOrderOfTwoLots(c)
      const {
        rows: [unlisted],
      } = await c.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)

      const res = await settle(order.id, unlisted!.id.toUpperCase())

      assert.equal(res.status, 422, `answered ${res.status}: ${res.text}`)
      for (const id of order.lot_ids) {
        assert.equal(await settledAt(c, id), null, 'a lot was settled by a refused request')
      }
    })
  })
})
