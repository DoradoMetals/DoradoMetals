import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import { OrderListSummary } from '@dorado/contracts'
import { mockSessions, restoreSessions, as, anonymous } from '#shared/testing/session.ts'
import { TEST_ACTOR, TEST_CUSTOMER } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'

// GET /api/orders/summary is a staff read, scoped by the viewer like the
// orders list (decision D1 of the roles-2 round, ruling 155). An owner's
// summary counts every order, unassigned ones included; an employee's counts
// only the orders assigned to them, and every count it returns is the number
// the scoped list returns for the same viewer and the same direction.

await mockSessions()
const { default: app } = await import('#app')

const OPTIONS = { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] }

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const cancel = (c: PoolClient, id: string) =>
  c.query(`UPDATE orders.orders SET cancelled_at = now() WHERE id = $1`, [id])

// A purchase order whose parcel was delivered, so its lots are on hand and
// count as unassigned lots (a lot on no refiner order).
const aDeliveredPurchase = async (c: PoolClient, customer: { id: string }, lots: number) => {
  const order = await anOrder(c, customer, { direction: 'purchase' })
    .withLots(lots, { metal_id: 'Gold', pre_melt: 10, purity: 0.9, unit: 't oz' })
    .withFulfillment()
  await c.query(
    `UPDATE shipping.shipments s
        SET shipping_status = 'Delivered', delivered_at = now()
       FROM fulfillments.shipments fs
       JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
      WHERE fs.shipment_id = s.id AND f.order_id = $1`,
    [order.id]
  )
  return order
}

// Three people's orders over one customer:
//   me (employee)   A1 purchase, open        A2 purchase, delivered, two lots
//                   A3 purchase, cancelled   A4 sale
//   other employee  B1 purchase, open        B2 purchase, delivered, three lots
//                   B3 purchase, cancelled   B4 sale
//   nobody          C1 purchase, open        C2 purchase, cancelled   C3 sale
async function world(c: PoolClient) {
  const customer = await aUser(c)
  const me = await anEmployee(c)
  const other = await anEmployee(c)
  const owner = await anOwner(c)
  const idle = await anEmployee(c)
  const purchase = () => anOrder(c, customer, { direction: 'purchase' }).withLots(1).withSpots()
  const sale = () => anOrder(c, customer, { direction: 'sale' }).withLots(1).withSpots()

  const a = [
    await purchase(),
    await aDeliveredPurchase(c, customer, 2),
    await purchase(),
    await sale(),
  ]
  const b = [
    await purchase(),
    await aDeliveredPurchase(c, customer, 3),
    await purchase(),
    await sale(),
  ]
  const nobody = [await purchase(), await purchase(), await sale()]
  await cancel(c, a[2]!.id)
  await cancel(c, b[2]!.id)
  await cancel(c, nobody[1]!.id)
  for (const order of a) await assignTo(c, 'orders.orders', order.id, me.id)
  for (const order of b) await assignTo(c, 'orders.orders', order.id, other.id)
  return { me, other, owner, idle }
}

const summaryOf = async (direction?: 'purchase' | 'sale'): Promise<OrderListSummary> => {
  const res = await request(app)
    .get('/api/orders/summary')
    .query(direction ? { direction } : {})
  assert.equal(res.status, 200, res.text)
  return OrderListSummary.parse(res.body)
}

const listCounts = async (query: Record<string, string>) => {
  const res = await request(app)
    .get('/api/orders')
    .query({ limit: '500', ...query })
  assert.equal(res.status, 200, res.text)
  return res.body.counts as { orders: number; unassigned_lots: number }
}

const countOf = (summary: OrderListSummary, state: string) =>
  summary.states.find((row) => row.state === state)?.count ?? 0

test('an employee with no assigned orders gets a summary of nothing, whatever else exists', async () => {
  await inPinnedTransaction(async (c) => {
    const { idle } = await world(c)
    await as(
      idle,
      async () => {
        for (const direction of [undefined, 'purchase', 'sale'] as const) {
          assert.deepEqual(await summaryOf(direction), {
            orders: 0,
            unassigned_lots: 0,
            states: [],
          })
        }
      },
      'employee'
    )
  }, OPTIONS)
})

test('an employee summary counts only the orders assigned to them, in every count it returns', async () => {
  await inPinnedTransaction(async (c) => {
    const { me } = await world(c)
    await as(
      me,
      async () => {
        const purchases = await summaryOf('purchase')
        assert.equal(purchases.orders, 3, 'A1, A2 and A3 are the employee’s purchases')
        assert.equal(countOf(purchases, 'Cancelled'), 1, 'only A3 is cancelled and theirs')
        assert.equal(
          purchases.states.reduce((sum, row) => sum + row.count, 0),
          3,
          'the states do not add up to the employee’s orders'
        )
        assert.equal(
          purchases.unassigned_lots,
          2,
          'only A2, delivered with two lots, has lots on hand'
        )

        const sales = await summaryOf('sale')
        assert.equal(sales.orders, 1, 'A4 is the employee’s only sale')
        assert.equal(
          sales.states.reduce((sum, row) => sum + row.count, 0),
          1
        )

        const both = await summaryOf()
        assert.equal(both.orders, 4, 'no direction counts the employee’s purchases and sale')
        assert.equal(countOf(both, 'Cancelled'), 1)
      },
      'employee'
    )
  }, OPTIONS)
})

test('every count of the summary is the count the scoped list returns, for an employee and for an owner', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, owner } = await world(c)
    for (const [viewer, role] of [
      [me, 'employee'],
      [owner, 'owner'],
    ] as const) {
      await as(
        viewer,
        async () => {
          for (const direction of ['purchase', 'sale'] as const) {
            const summary = await summaryOf(direction)
            const list = await listCounts({ direction })
            const who = `${role} ${direction}: `
            assert.equal(summary.orders, list.orders, `${who}orders`)
            assert.equal(summary.unassigned_lots, list.unassigned_lots, `${who}unassigned_lots`)
            assert.ok(summary.states.length > 0, `${who}the summary names no state`)
            for (const row of summary.states) {
              const inState = await listCounts({ direction, state: row.state })
              assert.equal(row.count, inState.orders, `${who}state ${row.state}`)
            }
          }
        },
        role
      )
    }
  }, OPTIONS)
})

test('an owner summary counts every order, unassigned ones included', async () => {
  await inPinnedTransaction(async (c) => {
    const customer = await aUser(c)
    const owner = await anOwner(c)
    const me = await anEmployee(c)
    await as(
      owner,
      async () => {
        const before = await summaryOf('purchase')
        const saleBefore = await summaryOf('sale')

        const mine = await aDeliveredPurchase(c, customer, 1)
        const nobodys = await anOrder(c, customer, { direction: 'purchase' })
          .withLots(1)
          .withSpots()
        await anOrder(c, customer, { direction: 'sale' }).withLots(1).withSpots()
        await assignTo(c, 'orders.orders', mine.id, me.id)
        await cancel(c, nobodys.id)

        const after = await summaryOf('purchase')
        assert.equal(after.orders, before.orders + 2, 'the owner summary lost an order')
        assert.equal(
          countOf(after, 'Cancelled'),
          countOf(before, 'Cancelled') + 1,
          'the unassigned cancelled order is not in the owner’s count'
        )
        assert.equal(
          after.unassigned_lots,
          before.unassigned_lots + 1,
          'the lot on the delivered order is not in the owner’s count'
        )
        const sale = await summaryOf('sale')
        assert.equal(sale.orders, saleBefore.orders + 1, 'the unassigned sale is not counted')
      },
      'owner'
    )
  }, OPTIONS)
})

test('the orders summary refuses a customer with 403 and an anonymous caller with 401', async () => {
  await inPinnedTransaction(async () => {
    await as(
      { ...TEST_CUSTOMER, role: 'user' },
      async () => {
        assert.equal((await request(app).get('/api/orders/summary')).status, 403)
        assert.equal(
          (await request(app).get('/api/orders/summary').query({ direction: 'purchase' })).status,
          403
        )
      },
      'user'
    )
    await anonymous(async () => {
      assert.equal((await request(app).get('/api/orders/summary')).status, 401)
    })
  }, OPTIONS)
})
