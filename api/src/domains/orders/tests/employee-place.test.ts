import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import {
  aHandover,
  aProduct,
  aUser,
  anAddress,
  paymentMethodId,
  saleServiceId,
} from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'

// POST /api/orders places the checkout it names. An employee places a
// customer's checkout only when the customer is assigned to them (ruling 155),
// and an order is assigned to an employee by their customer, a rule or their
// creating it for a customer of theirs - never because it is their own
// purchase or sale (decision D2).

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const OPTIONS = {
  actor: TEST_ACTOR.id,
  lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS],
}

type Buyer = { id: string; name: string | null; email: string | null; role?: string | null }

async function aReadySaleCheckout(c: PoolClient, buyer: Buyer): Promise<string> {
  const address = await anAddress(c, buyer)
  const product = await aProduct(c, { metal_id: 'Gold', content: 0.001, ask_premium: 1 })
  const basket = await as(buyer, () =>
    request(app)
      .put('/api/checkout/lots')
      .query({ direction: 'sale' })
      .send({ lots: [{ bullion_id: product.id, quantity: 1 }] })
  )
  assert.equal(basket.status, 200, basket.text)
  const carrier_service_id = await saleServiceId(c)
  const payment_method_id = await paymentMethodId(c, 'CARD', 'sale')
  const patched = await as(buyer, () =>
    request(app).patch('/api/checkout').send({
      direction: 'sale',
      recipient_address_id: address.id,
      payment_method_id,
    })
  )
  assert.equal(patched.status, 200, patched.text)
  await aHandover(c, patched.body.id, {
    direction: 'sale',
    method: 'DROPSHIP',
    choices: { shipment: { carrier_service_id } },
  })
  return patched.body.id as string
}

const ordersOf = async (c: PoolClient, user_id: string) =>
  (
    await c.query<{ id: string; assigned_to_id: string | null }>(
      `SELECT id, assigned_to_id FROM orders.orders WHERE user_id = $1`,
      [user_id]
    )
  ).rows

const assignmentRowsOf = async (c: PoolClient, order_id: string): Promise<number> =>
  (
    await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM crm.assignments WHERE order_id = $1`,
      [order_id]
    )
  ).rows[0]!.n

test('an employee does not place the checkout of a customer assigned to a colleague', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const colleague = await anEmployee(c)
    const owner = await anOwner(c)
    const theirs = await aUser(c, { funds: 1_000_000 })
    const mine = await aUser(c, { funds: 1_000_000 })
    const theirsToo = await aUser(c, { funds: 1_000_000 })
    await assignTo(c, 'auth.users', theirs.id, colleague.id)
    await assignTo(c, 'auth.users', mine.id, me.id)
    await assignTo(c, 'auth.users', theirsToo.id, colleague.id)
    const theirCheckout = await aReadySaleCheckout(c, theirs)
    const myCheckout = await aReadySaleCheckout(c, mine)
    const owedToOwner = await aReadySaleCheckout(c, theirsToo)

    await as(
      me,
      async () => {
        const refused = await request(app).post('/api/orders').send({ checkout_id: theirCheckout })
        assert.equal(refused.status, 403, `a colleague's customer answered ${refused.status}`)
        assert.equal(refused.body.order, undefined, 'the refusal carries the order')
        assert.deepEqual(await ordersOf(c, theirs.id), [], 'a refused place wrote an order')

        const own = await request(app).post('/api/orders').send({ checkout_id: myCheckout })
        assert.equal(own.status, 201, `a customer of their own answered ${own.status}: ${own.text}`)
        assert.equal(own.body.order.assigned_to_id, me.id)
      },
      'employee'
    )
    await as(
      owner,
      async () => {
        const placed = await request(app).post('/api/orders').send({ checkout_id: owedToOwner })
        assert.equal(placed.status, 201, placed.text)
        assert.equal(placed.body.order.assigned_to_id, colleague.id)
      },
      'owner'
    )
  }, OPTIONS)
})

test("an employee's own checkout, placed by them, is not assigned to them and they cannot finalize it", async () => {
  await inPinnedTransaction(async (c) => {
    const me = await aUser(c, { role: 'employee', funds: 1_000_000 })
    const checkout_id = await aReadySaleCheckout(c, me)
    await as(
      me,
      async () => {
        const placed = await request(app).post('/api/orders').send({ checkout_id })
        assert.equal(placed.status, 201, placed.text)
        const [order] = await ordersOf(c, me.id)
        assert.ok(order, 'no order was written')
        assert.notEqual(order.assigned_to_id, me.id, 'their own purchase or sale is theirs to run')
        assert.equal(order.assigned_to_id, null)
        assert.equal(await assignmentRowsOf(c, order.id), 0)

        const finalized = await request(app).post(`/api/orders/${order.id}/finalize`).send({})
        assert.equal(finalized.status, 403, `finalize answered ${finalized.status}`)
      },
      'employee'
    )
  }, OPTIONS)
})

// S2: a customer's order is the customer's, and nobody's to run until the
// customer's assignee, a rule or an owner takes it.
test("a customer's own checkout, placed by them, leaves the order unassigned", async () => {
  await inPinnedTransaction(async (c) => {
    const customer = await aUser(c, { funds: 1_000_000 })
    const checkout_id = await aReadySaleCheckout(c, customer)
    await as(
      customer,
      async () => {
        const placed = await request(app).post('/api/orders').send({ checkout_id })
        assert.equal(placed.status, 201, placed.text)
      },
      'user'
    )
    const [order] = await ordersOf(c, customer.id)
    assert.ok(order, 'no order was written')
    assert.equal(
      order.assigned_to_id,
      null,
      'the customer was made the assignee of their own order'
    )
    assert.equal(await assignmentRowsOf(c, order.id), 0)
  }, OPTIONS)
})
