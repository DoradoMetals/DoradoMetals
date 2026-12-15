import { test, afterAll, beforeEach } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import {
  aCart,
  aProduct,
  aUser,
  anAddress,
  carrierServiceId,
  fulfillmentMethodId,
  packageId,
  paymentMethodId,
  saleServiceId,
} from '#shared/testing/builders/index.ts'
import { BEGIN, afterStatement } from '#shared/testing/statement-log.ts'
import {
  INSERTS_ORDER,
  LOCKS_CHECKOUT_FOR_UPDATE,
  aPlaceablePurchase,
  aPlaceableSale,
  anOpenIntent,
  assertPlacementLocksFirst,
  assertStaffCreateInTransactions,
  inside,
  locksRow,
  recorded,
  spanHolding,
  spansOf,
} from '#shared/testing/draft-lock.ts'
import { anEmployee, anOwner } from '#shared/testing/roles.ts'
import * as moovFake from '#providers/moov/fake.ts'
import * as plaidFake from '#providers/plaid/fake.ts'
import * as banks from '#transactions/banks/service.ts'
import { AdminOrderCreate } from '@dorado/contracts'

process.env.MOOV_ACCOUNT_ID = 'acct_platform'

// A placement takes the checkout lock first and decides on what it reads after it.

await mockSessions()
const { default: app } = await import('#app')
const place = await import('#orders/place.ts')

beforeEach(() => {
  moovFake.reset()
  plaidFake.reset()
})

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS],
  })

const NO_WORLD: typeof place.LIVE = {
  buyLabel: async () => {},
  authorize: async () => {},
  confirm: async () => {},
}

const kindOf = (err: unknown) => (err as { kind?: string }).kind

const ordersOf = async (c: PoolClient, user_id: string) =>
  (
    await c.query<{ id: string }>(
      `SELECT id FROM orders.orders WHERE user_id = $1 ORDER BY number`,
      [user_id]
    )
  ).rows.map((r) => r.id)

async function shipmentOf(c: PoolClient, order_id: string) {
  const {
    rows: [row],
  } = await c.query(
    `SELECT s.id, s.carrier_service_id, s.package_id, s.pickup_date::text AS pickup_date,
            s.pickup_time::text AS pickup_time
       FROM shipping.shipments s
       JOIN fulfillments.shipments fs ON fs.shipment_id = s.id
       JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
      WHERE f.order_id = $1`,
    [order_id]
  )
  return row
}

test('a purchase placement sends BEGIN first, then the checkout FOR UPDATE, then every statement up to its COMMIT on that connection', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const { log, via, values, stop } = recorded()
    await place.place(draft.checkout_id, NO_WORLD).finally(stop)
    assertPlacementLocksFirst(log, via, values, draft.checkout_id)
  })
})

test('a sale placement with a card part sends BEGIN first, then the checkout FOR UPDATE, then every statement up to its COMMIT on that connection', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceableSale(c, { funds: 100, method: 'CARD' })
    await anOpenIntent(c, draft.person.id)
    const { log, via, values, stop } = recorded()
    await place.place(draft.checkout_id, NO_WORLD).finally(stop)
    assertPlacementLocksFirst(log, via, values, draft.checkout_id)
  })
})

test('a staff create takes the checkout FOR UPDATE first in each transaction that touches the checkout, and sends nothing outside a transaction before the order commits', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c, { funds: 1_000_000 })
    const address = await anAddress(c, customer)
    const product = await aProduct(c)
    await aCart(c, customer, { direction: 'sale' })
    const body = AdminOrderCreate.parse({
      direction: 'sale',
      user_id: customer.id,
      lots: [{ bullion_id: product.id, quantity: 1 }],
      fulfillment: {
        method_id: await fulfillmentMethodId(c, 'DROPSHIP', 'sale'),
        choices: { shipment: { carrier_service_id: await saleServiceId(c) } },
      },
      payment_method_id: await paymentMethodId(c, 'CREDIT', 'sale'),
      recipient_address_id: address.id,
    })
    const { log, via, stop } = recorded()
    await place.placeForAdmin(body, NO_WORLD).finally(stop)
    assertStaffCreateInTransactions(log, via)
  })
})

test('a carrier service, a box and a pickup date written just before the placement takes the lock are on the order shipment, and the label purchase reads them', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT', {
      method: 'CARRIER PICKUP',
      scheduled: true,
    })
    const chosen = {
      carrier_service_id: await carrierServiceId(c, 'Priority Overnight'),
      package_id: await packageId(c, 'Medium Box'),
      pickup_date: '2026-09-16',
      pickup_time: '13:00:00',
    }
    const write = async () => {
      const res = await as(draft.person, () =>
        request(app).patch(`/api/fulfillments/${draft.fulfillment_id}`).send({ shipment: chosen })
      )
      assert.equal(res.status, 200, res.text)
    }
    const read: Record<string, unknown>[] = []
    const world: typeof place.LIVE = {
      ...NO_WORLD,
      buyLabel: async (shipment_id) => {
        const { rows } = await c.query(
          `SELECT carrier_service_id, package_id, pickup_date::text AS pickup_date,
                  pickup_time::text AS pickup_time
             FROM shipping.shipments WHERE id = $1`,
          [shipment_id]
        )
        read.push(rows[0])
      },
    }
    const hook = afterStatement((sql) => BEGIN.test(sql), write)
    const placed = await place.place(draft.checkout_id, world).finally(hook.stop)
    assert.ok(hook.ran(), 'the placement opened no transaction')
    const shipment = await shipmentOf(c, placed.order.id)
    for (const [key, value] of Object.entries(chosen)) {
      assert.equal(shipment?.[key], value, `the order shipment does not hold the new ${key}`)
    }
    assert.deepEqual(read, [chosen], 'the label purchase read other choices')
  })
})

test('a pickup date written just before the placement takes the lock completes the draft, and the order is placed with it', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT', { method: 'CARRIER PICKUP' })
    const chosen = { pickup_date: '2026-09-16', pickup_time: '13:00:00' }
    const write = async () => {
      const res = await as(draft.person, () =>
        request(app).patch(`/api/fulfillments/${draft.fulfillment_id}`).send({ shipment: chosen })
      )
      assert.equal(res.status, 200, res.text)
    }
    const hook = afterStatement((sql) => BEGIN.test(sql), write)
    const placed = await place.place(draft.checkout_id, NO_WORLD).finally(hook.stop)
    assert.ok(hook.ran(), 'the placement opened no transaction')
    const shipment = await shipmentOf(c, placed.order.id)
    assert.equal(shipment?.pickup_date, chosen.pickup_date)
    assert.equal(shipment?.pickup_time, chosen.pickup_time)
  })
})

test('a payout method chosen just before the placement takes the lock sets the payout fee of the order', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const ach = await paymentMethodId(c, 'ACH', 'purchase')
    const wire = await paymentMethodId(c, 'WIRE', 'purchase')
    await c.query(`UPDATE checkout.checkouts SET payment_method_id = $2 WHERE id = $1`, [
      draft.checkout_id,
      ach,
    ])
    const {
      rows: [fees],
    } = await c.query<{ ach: string; wire: string }>(
      `SELECT (SELECT COALESCE(flat_fee, 0) FROM payments.methods WHERE id = $1) AS ach,
              (SELECT COALESCE(flat_fee, 0) FROM payments.methods WHERE id = $2) AS wire`,
      [ach, wire]
    )
    assert.notEqual(Number(fees!.wire), Number(fees!.ach), 'the two methods carry the same fee')
    const write = async () => {
      const res = await as(draft.person, () =>
        request(app).patch('/api/checkout').send({ direction: 'purchase', payment_method_id: wire })
      )
      assert.equal(res.status, 200, res.text)
    }
    const hook = afterStatement((sql) => BEGIN.test(sql), write)
    const placed = await place.place(draft.checkout_id, NO_WORLD).finally(hook.stop)
    assert.ok(hook.ran(), 'the placement opened no transaction')
    const {
      rows: [totals],
    } = await c.query<{ payout_fee: string }>(
      `SELECT payout_fee FROM orders.transactions WHERE order_id = $1`,
      [placed.order.id]
    )
    assert.equal(Number(totals?.payout_fee), Number(fees!.wire), 'the order carries the old fee')
  })
})

test('a recipient address chosen just before a sale placement takes the lock is the address of the order', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceableSale(c, { funds: 1_000_000 })
    const moved = await anAddress(c, draft.person, {
      state: 'CO',
      zip: '80202',
      city: 'Denver',
      default_shipping: false,
    })
    const write = async () => {
      const res = await as(draft.person, () =>
        request(app)
          .patch('/api/checkout')
          .send({ direction: 'sale', recipient_address_id: moved.id })
      )
      assert.equal(res.status, 200, res.text)
    }
    const hook = afterStatement((sql) => BEGIN.test(sql), write)
    const placed = await place.place(draft.checkout_id, NO_WORLD).finally(hook.stop)
    assert.ok(hook.ran(), 'the placement opened no transaction')
    const {
      rows: [address],
    } = await c.query<{ source_address_id: string }>(
      `SELECT source_address_id FROM orders.addresses WHERE order_id = $1`,
      [placed.order.id]
    )
    assert.equal(address?.source_address_id, moved.id, 'the order took the old address')
  })
})

test('a basket replaced just before the placement takes the lock is the basket of the order', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const first = await aProduct(c)
    const second = await aProduct(c)
    const write = async () => {
      const res = await as(draft.person, () =>
        request(app)
          .put('/api/checkout/lots')
          .query({ direction: 'purchase' })
          .send({
            lots: [
              { bullion_id: first.id, quantity: 1 },
              { bullion_id: second.id, quantity: 1 },
            ],
          })
      )
      assert.equal(res.status, 200, res.text)
    }
    const hook = afterStatement((sql) => BEGIN.test(sql), write)
    const placed = await place.place(draft.checkout_id, NO_WORLD).finally(hook.stop)
    assert.ok(hook.ran(), 'the placement opened no transaction')
    const { rows } = await c.query<{ bullion_id: string }>(
      `SELECT li.bullion_id FROM orders.lots ol JOIN inventory.lots li ON li.id = ol.lot_id
        WHERE ol.order_id = $1 ORDER BY li.bullion_id`,
      [placed.order.id]
    )
    assert.deepEqual(
      rows.map((r) => r.bullion_id),
      [first.id, second.id].sort(),
      'the order holds another basket'
    )
  })
})

test('a basket emptied just before the placement takes the lock leaves nothing to place, and the placement is refused as incomplete', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const write = async () => {
      const res = await as(draft.person, () =>
        request(app).delete('/api/checkout/lots').query({ direction: 'purchase' })
      )
      assert.equal(res.status, 200, res.text)
    }
    const hook = afterStatement((sql) => BEGIN.test(sql), write)
    try {
      await assert.rejects(
        () => place.place(draft.checkout_id, NO_WORLD),
        (e: unknown) =>
          kindOf(e) === 'invalid' &&
          /not complete - missing lots/.test(String((e as Error).message))
      )
    } finally {
      hook.stop()
    }
    assert.ok(hook.ran(), 'the placement opened no transaction')
    assert.deepEqual(await ordersOf(c, draft.person.id), [], 'an order was written')
  })
})

test('a purchase placement asks for the label and sends the mail only after its transaction commits', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const { log, via, stop } = recorded()
    const mark = (what: string) => async () => {
      log.push(`-- the world: ${what}`)
      via.push('world')
    }
    const world: typeof place.LIVE = {
      buyLabel: mark('buyLabel'),
      authorize: mark('authorize'),
      confirm: mark('confirm'),
    }
    await place.place(draft.checkout_id, world).finally(stop)
    assertAfterCommit(log, via, ['buyLabel', 'confirm'])
  })
})

test('a sale placement with a card part sends the amount to the card processor only after its transaction commits', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceableSale(c, { method: 'CARD' })
    await anOpenIntent(c, draft.person.id)
    const { log, via, stop } = recorded()
    const mark = (what: string) => async () => {
      log.push(`-- the world: ${what}`)
      via.push('world')
    }
    const world: typeof place.LIVE = {
      buyLabel: mark('buyLabel'),
      authorize: mark('authorize'),
      confirm: mark('confirm'),
    }
    await place.place(draft.checkout_id, world).finally(stop)
    assertAfterCommit(log, via, ['authorize'])
  })
})

function assertAfterCommit(log: string[], via: string[], expected: string[]): void {
  const spans = spansOf(log, via)
  const placed = spanHolding(spans, via, log.findIndex(INSERTS_ORDER))
  assert.ok(placed, 'the order was written outside a transaction')
  const calls = log
    .map((sql, at) => ({ sql, at }))
    .filter(({ sql }) => sql.startsWith('-- the world: '))
  assert.deepEqual(
    calls.map(({ sql }) => sql.replace('-- the world: ', '')),
    expected,
    'the placement asked the outside world for something else'
  )
  for (const { sql, at } of calls) {
    assert.ok(at > placed.to, `${sql} ran before the placement committed`)
    assert.ok(
      !spans.some((s) => s.from < at && at < s.to),
      `${sql} ran while a transaction was open`
    )
  }
}

test('a purchase placement locks the checkout, then the fulfillment, then the shipment', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const {
      rows: [link],
    } = await c.query<{ shipment_id: string }>(
      `SELECT shipment_id FROM fulfillments.shipments WHERE fulfillment_id = $1`,
      [draft.fulfillment_id]
    )
    const { log, via, values, stop } = recorded()
    await place.place(draft.checkout_id, NO_WORLD).finally(stop)
    const span = spanHolding(spansOf(log, via), via, log.findIndex(INSERTS_ORDER))
    assert.ok(span, 'the order was written outside a transaction')
    const firstIn = (table: string, id: string) =>
      inside(log, span).find((at) => locksRow(log[at]!, table) && values[at]!.includes(id)) ?? -1
    const checkout = inside(log, span).find((at) => LOCKS_CHECKOUT_FOR_UPDATE(log[at]!)) ?? -1
    const fulfillment = firstIn('fulfillments.fulfillments', draft.fulfillment_id)
    const shipment = firstIn('shipping.shipments', link!.shipment_id)
    assert.ok(fulfillment >= 0 && shipment >= 0, 'the placement locked no fulfillment or shipment')
    assert.ok(checkout >= 0, 'the placement took no lock on the checkout')
    assert.ok(checkout < fulfillment, 'the fulfillment was locked before the checkout')
    assert.ok(fulfillment < shipment, 'the shipment was locked before the fulfillment')
  })
})

test('a sale paid by credit alone sends BEGIN first, then the checkout FOR UPDATE, then every statement up to its COMMIT on that connection', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceableSale(c, { funds: 1_000_000 })
    const { log, via, values, stop } = recorded()
    await place.place(draft.checkout_id, NO_WORLD).finally(stop)
    assertPlacementLocksFirst(log, via, values, draft.checkout_id)
  })
})

test('a staff create of a purchase with an assignee and a linked payout sends nothing outside a transaction before the order commits', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const address = await anAddress(c, customer)
    const product = await aProduct(c)
    const assignee = await anEmployee(c)
    const link = await banks.linkFromPlaid(customer.id, {
      public_token: 'public-sandbox-draft-lock',
      account_id: 'plaid-acct-draft-lock',
      rail: 'ACH',
    })
    await aCart(c, customer, { direction: 'purchase' })
    const body = AdminOrderCreate.parse({
      direction: 'purchase',
      user_id: customer.id,
      assigned_to_id: assignee.id,
      lots: [{ bullion_id: product.id, quantity: 1 }],
      fulfillment: {
        method_id: await fulfillmentMethodId(c, 'CARRIER DROPOFF', 'purchase'),
        choices: {
          shipment: {
            shipper_address_id: address.id,
            package_id: await packageId(c, 'Small Box'),
            carrier_service_id: await carrierServiceId(c, 'Express Saver'),
          },
        },
      },
      payout: { method: 'ACH', bank_link_id: link.id },
    })
    const { log, via, stop } = recorded()
    const placed = await place.placeForAdmin(body, NO_WORLD).finally(stop)
    assert.equal(placed.order.assigned_to_id, assignee.id)
    assertStaffCreateInTransactions(log, via)
  })
})

test('a staff method change that ends just before the placement takes the lock is the method of the order and of its parcel', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT', {
      method: 'CARRIER PICKUP',
      scheduled: true,
    })
    const owner = await anOwner(c)
    const dropoff = await fulfillmentMethodId(c, 'CARRIER DROPOFF', 'purchase')
    const write = async () => {
      const res = await as(
        owner,
        () =>
          request(app)
            .post('/api/fulfillments/set_method')
            .send({ fulfillment_id: draft.fulfillment_id, method_id: dropoff }),
        'owner'
      )
      assert.equal(res.status, 200, res.text)
    }
    const hook = afterStatement((sql) => BEGIN.test(sql), write)
    const placed = await place.place(draft.checkout_id, NO_WORLD).finally(hook.stop)
    assert.ok(hook.ran(), 'the placement opened no transaction')
    const {
      rows: [row],
    } = await c.query(
      `SELECT f.method_id, s.pickup_type
         FROM fulfillments.fulfillments f
         JOIN fulfillments.shipments fs ON fs.fulfillment_id = f.id
         JOIN shipping.shipments s ON s.id = fs.shipment_id
        WHERE f.order_id = $1`,
      [placed.order.id]
    )
    assert.equal(row?.method_id, dropoff, 'the order holds the old method')
    assert.equal(row?.pickup_type, 'Store Dropoff', 'the parcel was sealed for the old method')
  })
})
