import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aPayout, aRefiningOrder, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'
import { statusOfDomainError } from '#shared/errors.ts'
import * as payouts from '#transactions/payouts/service.ts'

// A refiner order has no customer, so no table says whose payment details a
// payout on it may use. Until one does, naming payment details on a refiner
// order payout is the owner's, as naming a bank link is. An employee who holds
// the refiner order and the customer whose details they are answers 403 and no
// payments.transfers row is written. An owner's answer does not change, and
// neither does an employee's refiner-order payout that names neither a bank
// link nor details, or an employee's payout on their own customer's order.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] })

// An employee who holds a refiner order that owes money (a buy order holding
// the lots of a finalized purchase) and a customer who has payment details; an
// owner. The employee reaches both by the ordinary assignment rules, so any
// refusal below is about the refiner order.
async function world(c: PoolClient) {
  const me = await anEmployee(c)
  const owner = await anOwner(c)
  const customer = await aUser(c)
  await assignTo(c, 'auth.users', customer.id, me.id)
  const details = await aPayout(c, customer)
  const purchase = await anOrder(c, await aUser(c), { direction: 'purchase' })
    .withLots(2, { confirmed: true })
    .withSpots()
    .withTotals({ total: 900 })
  await c.query(`UPDATE orders.orders SET spots_locked = true WHERE id = $1`, [purchase.id])
  const refiner = await aRefiningOrder(c, purchase, { direction: 'buy' })
  await assignTo(c, 'refining.orders', refiner.id, me.id)
  return { me, owner, customer, details, refiner }
}

const transfersOf = async (c: PoolClient, column: 'order_id' | 'refining_order_id', id: string) =>
  (
    await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM payments.transfers WHERE ${column} = $1`,
      [id]
    )
  ).rows[0]!.n

const openOnRefiner = (refining_order_id: string, details_id?: string) =>
  request(app)
    .post('/api/payments/payouts')
    .send({ refining_order_id, rail: 'WIRE', ...(details_id ? { details_id } : {}) })

test('an employee naming payment details on a refiner-order payout answers 403 and nothing is written', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.me,
      async () => {
        const res = await openOnRefiner(w.refiner.id, w.details.id)
        assert.equal(res.status, 403, `answered ${res.status}: ${res.text.slice(0, 120)}`)
      },
      'employee'
    )
    assert.equal(
      await transfersOf(c, 'refining_order_id', w.refiner.id),
      0,
      'a refused payout was written'
    )
  })
})

test('an owner naming payment details on a refiner-order payout opens it, with the details on it', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.owner,
      async () => {
        const res = await openOnRefiner(w.refiner.id, w.details.id)
        assert.equal(res.status, 201, `the owner answered ${res.status}: ${res.text.slice(0, 120)}`)
        assert.equal(res.body.details_id, w.details.id)
        assert.equal(await transfersOf(c, 'refining_order_id', w.refiner.id), 1)
      },
      'owner'
    )
  })
})

test('an employee opening a refiner-order payout that names no details and no bank link opens it, as before', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.me,
      async () => {
        const res = await openOnRefiner(w.refiner.id)
        assert.equal(res.status, 201, `answered ${res.status}: ${res.text.slice(0, 120)}`)
        assert.equal(res.body.details_id, null)
        assert.equal(res.body.bank_link_id, null)
        assert.equal(await transfersOf(c, 'refining_order_id', w.refiner.id), 1)
      },
      'employee'
    )
  })
})

test("an employee naming their own customer's payment details on their own customer's order opens the payout, as before", async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const { rows } = await query<{ id: string }>(
      `INSERT INTO orders.orders (direction, number, user_id)
       VALUES ('purchase', nextval('orders.purchase_number_seq'), $1) RETURNING id`,
      [w.customer.id],
      c
    )
    const order_id = rows[0]!.id
    await query(
      `INSERT INTO orders.transactions (order_id, total, post_charges_amount) VALUES ($1, 300, 300)`,
      [order_id],
      c
    )
    await assignTo(c, 'orders.orders', order_id, w.me.id)
    await as(
      w.me,
      async () => {
        const res = await request(app)
          .post('/api/payments/payouts')
          .send({ order_id, rail: 'WIRE', details_id: w.details.id })
        assert.equal(res.status, 201, `answered ${res.status}: ${res.text.slice(0, 120)}`)
        assert.equal(res.body.details_id, w.details.id)
        assert.equal(await transfersOf(c, 'order_id', order_id), 1)
      },
      'employee'
    )
  })
})

test('the service refuses payment details on a refiner order unless it is told the caller is an owner', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const body = {
      refining_order_id: w.refiner.id,
      rail: 'WIRE' as const,
      details_id: w.details.id,
    }
    await assert.rejects(
      () => payouts.openPayout(body),
      (error) => statusOfDomainError(error) === 403,
      'a call that does not say the caller is an owner opened the payout'
    )
    assert.equal(
      await transfersOf(c, 'refining_order_id', w.refiner.id),
      0,
      'a refused payout was written'
    )
    const opened = await payouts.openPayout(body, null, true)
    assert.equal(opened.details_id, w.details.id)
    assert.equal(await transfersOf(c, 'refining_order_id', w.refiner.id), 1)
  })
})
