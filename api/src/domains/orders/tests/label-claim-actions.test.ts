import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aUser, anAdmin, anOrder, anUnlabelledShipment } from '#shared/testing/builders/index.ts'
import * as rules from '#orders/rules.ts'
import type { OrderViewFacts } from '@dorado/contracts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

type Facts = OrderViewFacts

const parcel = (
  direction: string,
  tracking_number: string | null,
  shipping_status: string | null
) => ({ direction, tracking_number, shipping_status }) as Facts['shipments'][number]

const facts = (shipments: Facts['shipments'], direction = 'purchase'): Facts =>
  ({
    order: { direction, cancelled_at: null, order_sent: null, tracking_updated: null },
    totals: { total: 1000 },
    lots: [],
    address: {},
    shipments,
    pickup: null,
    payout: null,
    user: null,
    credited: false,
    reference: 'PO-1',
    state: 'Awaiting Receipt',
    payment: { received: 0, refunded: 0, refundable: 0, credit: 0, charge_received: false },
    adopt: { assayed_lots: 0, combining_lots: 0 },
    cases: { claims: 0, open_claims: 0, open_disputes: 0 },
    payout_methods: [],
  }) as unknown as Facts

const offered = (shipments: Facts['shipments'], direction = 'purchase') =>
  rules.actionsFor(facts(shipments, direction)).map((action) => action.name)

test('while the inbound parcel is Label Pending the actions offer release_label_claim and not buy_label', () => {
  const names = offered([parcel('Inbound', null, 'Label Pending')])
  assert.ok(names.includes('release_label_claim'), 'the claim cannot be released from the order')
  assert.ok(!names.includes('buy_label'), 'a label is offered for a claimed parcel')
})

test('with an empty status the actions offer buy_label and not release_label_claim', () => {
  const names = offered([parcel('Inbound', null, null)])
  assert.ok(names.includes('buy_label'))
  assert.ok(
    !names.includes('release_label_claim'),
    'a release is offered for a parcel with no claim'
  )
})

test('a labelled parcel is offered neither', () => {
  const names = offered([parcel('Inbound', '794600000003', 'Label Created')])
  assert.ok(!names.includes('buy_label'))
  assert.ok(!names.includes('release_label_claim'))
})

test('a Label Pending parcel that holds a tracking number is not offered a release, as the route refuses it', () => {
  const names = offered([parcel('Inbound', '794600000004', 'Label Pending')])
  assert.ok(!names.includes('release_label_claim'))
})

for (const direction of ['Return', 'Outbound']) {
  test(`a ${direction} parcel that is Label Pending is offered a release`, () => {
    const order = direction === 'Outbound' ? 'sale' : 'purchase'
    const names = offered([parcel(direction, null, 'Label Pending')], order)
    assert.ok(names.includes('release_label_claim'))
    assert.ok(!names.includes('buy_label'))
  })
}

const OPTS = {
  actor: TEST_ACTOR.id,
  lock: [LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS, LOCKS.FULFILLMENTS],
}

const claimedOrder = async (c: Parameters<typeof anAdmin>[0], status: string | null) => {
  const customer = await aUser(c)
  const staff = await anAdmin(c)
  const order = await anOrder(c, customer, { direction: 'purchase' })
  const shipment = await anUnlabelledShipment(c, order, { shipping_status: 'Label Pending' })
  await c.query(`UPDATE shipping.shipments SET shipping_status = $2 WHERE id = $1`, [
    shipment.id,
    status,
  ])
  return { customer, staff, order }
}

test("staff's view of an order whose inbound shipment is Label Pending offers release_label_claim and not buy_label", async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, order } = await claimedOrder(c, 'Label Pending')

      const res = await asAdmin(staff, () => request(app).get(`/api/orders/${order.id}`))

      assert.equal(res.status, 200, res.text)
      const names = (res.body.actions as { name: string }[]).map((action) => action.name)
      assert.ok(names.includes('release_label_claim'))
      assert.ok(!names.includes('buy_label'))
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test("staff's view of an order whose inbound shipment has an empty status offers buy_label and not release_label_claim", async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, order } = await claimedOrder(c, null)

      const res = await asAdmin(staff, () => request(app).get(`/api/orders/${order.id}`))

      assert.equal(res.status, 200, res.text)
      const names = (res.body.actions as { name: string }[]).map((action) => action.name)
      assert.ok(names.includes('buy_label'))
      assert.ok(!names.includes('release_label_claim'))
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('the customer of a claimed order is offered neither action', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order } = await claimedOrder(c, 'Label Pending')

      const res = await as({ ...customer, role: 'user' }, () =>
        request(app).get(`/api/orders/${order.id}`)
      )

      assert.equal(res.status, 200, res.text)
      const names = (res.body.actions as { name: string }[]).map((action) => action.name)
      assert.ok(!names.includes('buy_label'))
      assert.ok(!names.includes('release_label_claim'))
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})
