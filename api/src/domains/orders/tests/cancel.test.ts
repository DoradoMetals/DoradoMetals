import { test, afterAll, afterEach } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { answers, fedexStub, labelBody, refuses, timesOut } from '#shared/testing/fedex-stub.ts'
import type { FedexStub } from '#shared/testing/fedex-stub.ts'
import {
  aUser,
  anAddress,
  anOrder,
  packageId,
  carrierServiceId,
} from '#shared/testing/builders/index.ts'

await mockSessions()
const orders = await import('#orders/service.ts')

afterAll(async () => {
  await restoreSessions()
  await pool.end()
})

async function aCancellableOrder(c: PoolClient, method = 'CARRIER DROPOFF') {
  const seller = await aUser(c, { name: 'Cancel Test Seller' })
  const address = await anAddress(c, seller)
  const order = await anOrder(c, seller, { direction: 'purchase' })
    .withLots(1)
    .withAddress(address)
    .withFulfillment(method)
    .withTotals({ total: 500 })
  return {
    order_id: order.id,
    input: {
      carrier_service_id: await carrierServiceId(c),
      package_id: await packageId(c),
    },
  }
}

const returnShipmentsFor = async (c: PoolClient, order_id: string) => {
  const { rows } = await c.query(
    `SELECT s.id, s.tracking_number, s.label FROM shipping.shipments s
      JOIN fulfillments.shipments fs ON fs.shipment_id = s.id
      JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
     WHERE f.order_id = $1 AND s.direction = 'Return'`,
    [order_id]
  )
  return rows
}

test('the return shipment commits before the carrier is asked, and a failure leaves it standing', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const { order_id, input } = await aCancellableOrder(c)

      const failing = async () => {
        throw new Error('FEDEX IS DOWN')
      }

      const answered = await orders.cancel(order_id, input, failing)
      assert.equal(answered.state, 'Cancelled', 'a failed label purchase did not answer the order')

      const shipments = await returnShipmentsFor(c, order_id)
      assert.equal(shipments.length, 1, 'the failed call did not leave exactly one return shell')
      assert.equal(
        shipments[0].tracking_number,
        null,
        'a failed carrier call still recorded a tracking number'
      )
      assert.equal(shipments[0].label, null, 'a failed carrier call still recorded a label')

      const {
        rows: [orderRow],
      } = await c.query(`SELECT spots_locked, cancelled_at FROM orders.orders WHERE id = $1`, [
        order_id,
      ])
      assert.equal(orderRow.spots_locked, false, "the WRITE step's own unpin did not commit")
      assert.ok(
        orderRow.cancelled_at,
        'the WRITE step committed before the carrier call, so cancelled_at should stand ' +
          'even though the label purchase failed'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('calling cancel again reuses the same shell instead of minting a second return shipment', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const { order_id, input } = await aCancellableOrder(c)

      const failing = async () => {
        throw new Error('FEDEX IS DOWN')
      }
      await orders.cancel(order_id, input, failing)

      const asked: string[] = []
      const succeeding = async (shipment_id: string) => {
        asked.push(shipment_id)
      }
      const view = await orders.cancel(order_id, input, succeeding)

      const returns = view.shipments.filter((s) => s.direction === 'Return')
      assert.equal(returns.length, 1, 'a retry minted a second return shipment')
      assert.deepEqual(asked, [returns[0].id], 'the retry labelled a different parcel')

      const shipments = await returnShipmentsFor(c, order_id)
      assert.equal(shipments.length, 1, 'a second return shipment row exists in the database')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a clean cancel buys the label against the row it already committed', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const { order_id, input } = await aCancellableOrder(c)

      const asked: string[] = []
      const succeeding = async (shipment_id: string) => {
        asked.push(shipment_id)
      }
      const view = await orders.cancel(order_id, input, succeeding)

      assert.equal(view.order.spots_locked, false)
      assert.ok(view.order.cancelled_at, 'cancel did not stamp cancelled_at')
      assert.equal(view.state, 'Cancelled')
      const returns = view.shipments.filter((s) => s.direction === 'Return')
      assert.equal(returns.length, 1)
      assert.deepEqual(asked, [returns[0].id])
      assert.equal(returns[0].carrier_service_id, input.carrier_service_id)
      assert.equal(returns[0].package_id, input.package_id)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a pickup order is cancelled with no return label at all', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const { order_id, input } = await aCancellableOrder(c, 'PICKUP')

      const asked: string[] = []
      const view = await orders.cancel(order_id, input, async (shipment_id: string) => {
        asked.push(shipment_id)
      })

      assert.deepEqual(asked, [], 'a carrier was asked for a label the customer will never post')
      assert.equal(view.order.spots_locked, false, 'the cancel did not commit its own unpin')
      assert.deepEqual(await returnShipmentsFor(c, order_id), [], 'a return parcel was minted')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a cancel before pricing insures the return for what came in, not for zero', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const seller = await aUser(c, { name: 'Unpriced Cancel Seller' })
      const address = await anAddress(c, seller)
      const order = await anOrder(c, seller, { direction: 'purchase' })
        .withLots(1)
        .withAddress(address)
        .withFulfillment()
      const inbound = await c.query(
        `SELECT s.id FROM shipping.shipments s
           JOIN fulfillments.shipments fs ON fs.shipment_id = s.id
           JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
          WHERE f.order_id = $1 AND s.direction <> 'Return'`,
        [order.id]
      )
      await c.query(`UPDATE shipping.shipments SET declared_value = 4000 WHERE id = $1`, [
        inbound.rows[0].id,
      ])

      const view = await orders.cancel(
        order.id,
        { carrier_service_id: await carrierServiceId(c), package_id: await packageId(c) },
        async () => {}
      )

      const leg = view.shipments.find((s) => s.direction === 'Return')
      assert.equal(leg?.insured, true, 'metal with no order total went back uninsured')
      assert.ok(Number(leg?.declared_value) > 0, 'the return was declared at zero')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

let stub: FedexStub | null = null

afterEach(() => {
  stub?.stop()
  stub = null
})

const returnLegOf = async (c: PoolClient, order_id: string) =>
  (
    await c.query(
      `SELECT s.shipping_status, s.tracking_number
         FROM shipping.shipments s
         JOIN fulfillments.shipments fs ON fs.shipment_id = s.id
         JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
        WHERE f.order_id = $1 AND s.direction = 'Return'`,
      [order_id]
    )
  ).rows[0]

const ENDS_WITH_NO_LABEL = [
  ['a time-out', timesOut(), 'Label Pending'],
  ['a 503', refuses(503, 'the service is unavailable'), 'Label Pending'],
  ['a 400', refuses(400, 'the recipient address cannot be used'), null],
  ['a 422', refuses(422, 'the recipient address cannot be used'), null],
] as const

for (const [what, reply, status] of ENDS_WITH_NO_LABEL) {
  test(`a return label purchase that ends in ${what} answers the cancelled order and leaves the return leg ${status ?? 'empty'}`, async () => {
    await inPinnedTransaction(
      async (c: PoolClient) => {
        const { order_id, input } = await aCancellableOrder(c)
        const bought = (stub = fedexStub({ replies: { label: reply } }))

        const view = await orders.cancel(order_id, input)

        assert.equal(view.state, 'Cancelled')
        assert.ok(view.order.cancelled_at, 'cancel did not stamp cancelled_at')
        assert.equal(bought.calls.label, 1, 'the return label was not asked for once')
        const leg = await returnLegOf(c, order_id)
        assert.deepEqual([leg.shipping_status, leg.tracking_number], [status, null])
      },
      { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
    )
  })
}

test('a return label purchase that returns a label records it on the return leg', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const { order_id, input } = await aCancellableOrder(c)
      stub = fedexStub({ tracking: '794600000008' })

      const view = await orders.cancel(order_id, input)

      assert.equal(view.state, 'Cancelled')
      const leg = await returnLegOf(c, order_id)
      assert.deepEqual(
        [leg.shipping_status, leg.tracking_number],
        ['Label Created', '794600000008']
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a return label with no file is voided and leaves the return leg empty, and the cancel answers the order', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const { order_id, input } = await aCancellableOrder(c)
      const bought = (stub = fedexStub({
        tracking: '794600000009',
        replies: { label: answers(labelBody('794600000009', null)) },
      }))

      const view = await orders.cancel(order_id, input)

      assert.equal(view.state, 'Cancelled')
      assert.equal(bought.calls.cancel, 1, 'the label with no file was not voided once')
      const leg = await returnLegOf(c, order_id)
      assert.deepEqual([leg.shipping_status, leg.tracking_number], [null, null])
      const { rows } = await c.query(
        `SELECT count(*)::int AS n
           FROM shipping.cancelled_labels cl
           JOIN fulfillments.shipments fs ON fs.shipment_id = cl.shipment_id
           JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
          WHERE f.order_id = $1`,
        [order_id]
      )
      assert.equal(rows[0].n, 0, 'a label with no file went on record')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})
