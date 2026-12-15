import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import { ORDER_STATE } from '#db/orders/repo.ts'
import * as checkouts from '#db/checkout/checkouts/repo.ts'
import * as fulfillments from '#db/fulfillments/repo.ts'
import * as fulfillmentService from '#logistics/fulfillments/service.ts'
import { anAddress, type BuiltAddress } from '#shared/testing/builders/places.ts'
import { anOrder, type BuiltOrder } from '#shared/testing/builders/orders.ts'
import { aUser, type BuiltUser } from '#shared/testing/builders/users.ts'
import { aDraftOf, START } from '#shared/testing/fulfillment-choices.ts'
import type { Direction, FulfillmentPatchBody } from '@dorado/contracts'

export type ParcelHold = 'shipper' | 'recipient' | 'pickup'
export type Hold = 'source' | ParcelHold

export const PARCEL_HOLDS: readonly ParcelHold[] = ['shipper', 'recipient', 'pickup']
export const HOLDS: readonly Hold[] = ['source', ...PARCEL_HOLDS]

export type Choose = (fulfillment_id: string, body: FulfillmentPatchBody) => Promise<void>

export type Placed = {
  customer: BuiltUser
  held: BuiltAddress
  source: BuiltAddress
  spare: BuiltAddress
  order: BuiltOrder
  fulfillment_id: string
}

const COLUMN: Record<ParcelHold, string> = {
  shipper: 'shipper_address_id',
  recipient: 'recipient_address_id',
  pickup: 'pickup_address_id',
}

export const bodyNaming = (hold: ParcelHold, address_id: string): FulfillmentPatchBody => {
  if (hold === 'shipper') return { shipment: { shipper_address_id: address_id } }
  if (hold === 'recipient') return { shipment: { recipient_address_id: address_id } }
  return { pickup: { pickup_address_id: address_id, start_time: START } }
}

export const throughService =
  (c: PoolClient): Choose =>
  async (fulfillment_id, body) => {
    await fulfillmentService.patchChoices(fulfillment_id, body, c)
  }

const methodOf = (hold: Hold, direction: Direction): string => {
  if (direction === 'sale') return 'DROPSHIP'
  return hold === 'pickup' ? 'PICKUP' : 'CARRIER DROPOFF'
}

export async function stateOf(c: PoolClient, order_id: string): Promise<string> {
  const { rows } = await c.query<{ state: string }>(
    `SELECT ${ORDER_STATE} AS state FROM orders.orders o WHERE o.id = $1`,
    [order_id]
  )
  return rows[0]!.state
}

const IN_WORK: Record<Direction, string> = {
  purchase: 'Awaiting Receipt',
  sale: 'Awaiting Payment',
}

export async function aPlacedOrder(
  c: PoolClient,
  customer: BuiltUser,
  source: BuiltAddress,
  options: { direction?: Direction; hold?: Hold } = {}
): Promise<{ order: BuiltOrder; fulfillment_id: string }> {
  const direction = options.direction ?? 'purchase'
  const order = await anOrder(c, customer, { direction })
    .withLots(1)
    .withAddress(source)
    .withFulfillment(methodOf(options.hold ?? 'source', direction))
  await checkouts.update(order.checkout_id, { fulfillment_id: null }, c)
  const row = await fulfillments.getByOrder(order.id, c)
  assert.ok(row, `order ${order.id} was built with no fulfillment`)
  assert.equal(await stateOf(c, order.id), IN_WORK[direction], 'the fixture order is not in work')
  return { order, fulfillment_id: row.id }
}

export async function aPlacedOrderHolding(
  c: PoolClient,
  hold: Hold,
  choose: Choose,
  options: { direction?: Direction; customer?: BuiltUser } = {}
): Promise<Placed> {
  const customer = options.customer ?? (await aUser(c))
  const source = await anAddress(c, customer, { default_shipping: false })
  const held =
    hold === 'source' ? source : await anAddress(c, customer, { default_shipping: false })
  const spare = await anAddress(c, customer, { default_shipping: false })
  const { order, fulfillment_id } = await aPlacedOrder(c, customer, source, {
    direction: options.direction,
    hold,
  })
  if (hold !== 'source') await choose(fulfillment_id, bodyNaming(hold, held.id))
  return { customer, held, source, spare, order, fulfillment_id }
}

export async function aDraftNaming(
  c: PoolClient,
  hold: ParcelHold,
  choose: Choose,
  person?: BuiltUser
): Promise<{ customer: BuiltUser; held: BuiltAddress; fulfillment_id: string }> {
  const customer = person ?? (await aUser(c))
  const held = await anAddress(c, customer, { default_shipping: false })
  const { fulfillment_id } = await aDraftOf(c, customer, hold === 'pickup' ? 'PICKUP' : 'SHIPMENT')
  await choose(fulfillment_id, bodyNaming(hold, held.id))
  return { customer, held, fulfillment_id }
}

export async function namingWithoutOwner(
  c: PoolClient,
  fulfillment_id: string,
  hold: ParcelHold,
  address_id: string
): Promise<void> {
  if (hold === 'pickup') {
    await c.query(
      `UPDATE fulfillments.pickups SET pickup_address_id = $2 WHERE fulfillment_id = $1`,
      [fulfillment_id, address_id]
    )
  } else {
    await c.query(
      `UPDATE shipping.shipments s
          SET ${COLUMN[hold]} = $2
         FROM fulfillments.shipments fs
        WHERE fs.shipment_id = s.id AND fs.fulfillment_id = $1`,
      [fulfillment_id, address_id]
    )
  }
  const { rows } =
    hold === 'pickup'
      ? await c.query<{ user_id: string | null }>(
          `SELECT p.user_id FROM fulfillments.pickups p WHERE p.fulfillment_id = $1`,
          [fulfillment_id]
        )
      : await c.query<{ user_id: string | null }>(
          `SELECT s.user_id
             FROM shipping.shipments s
             JOIN fulfillments.shipments fs ON fs.shipment_id = s.id
            WHERE fs.fulfillment_id = $1`,
          [fulfillment_id]
        )
  assert.equal(rows.length, 1, `fulfillment ${fulfillment_id} has no ${hold} row`)
  assert.equal(
    rows[0]!.user_id,
    null,
    `the ${hold} parcel of a placed order has an owner of its own`
  )
}

export async function parcelColumn(
  c: PoolClient,
  fulfillment_id: string,
  hold: ParcelHold
): Promise<string | null> {
  const { rows } =
    hold === 'pickup'
      ? await c.query<{ row: Record<string, string | null> }>(
          `SELECT to_jsonb(p) AS row FROM fulfillments.pickups p WHERE p.fulfillment_id = $1`,
          [fulfillment_id]
        )
      : await c.query<{ row: Record<string, string | null> }>(
          `SELECT to_jsonb(s) AS row
             FROM shipping.shipments s
             JOIN fulfillments.shipments fs ON fs.shipment_id = s.id
            WHERE fs.fulfillment_id = $1`,
          [fulfillment_id]
        )
  assert.equal(rows.length, 1, `fulfillment ${fulfillment_id} has no ${hold} row`)
  return rows[0]!.row[COLUMN[hold]] ?? null
}

export async function rowsAround(
  c: PoolClient,
  held_id: string,
  user_id: string,
  parcel: { fulfillment_id: string; hold: ParcelHold } | null
): Promise<{ address: unknown; book: unknown; parcel: string | null }> {
  const address = await c.query(
    `SELECT to_jsonb(a) AS row FROM places.addresses a WHERE a.id = $1`,
    [held_id]
  )
  const book = await c.query(
    `SELECT to_jsonb(ua) AS row FROM places.user_addresses ua
      WHERE ua.address_id = $1 AND ua.user_id = $2`,
    [held_id, user_id]
  )
  return {
    address: address.rows[0]?.row ?? null,
    book: book.rows[0]?.row ?? null,
    parcel: parcel ? await parcelColumn(c, parcel.fulfillment_id, parcel.hold) : null,
  }
}

export async function orderAddressRows(c: PoolClient, order_id: string): Promise<unknown[]> {
  const { rows } = await c.query(
    `SELECT to_jsonb(oa) AS row FROM orders.addresses oa WHERE oa.order_id = $1 ORDER BY oa.id`,
    [order_id]
  )
  return rows.map((r) => r.row)
}

export async function readyToPay(c: PoolClient, order: BuiltOrder): Promise<void> {
  await c.query(
    `UPDATE shipping.shipments s
        SET shipping_status = 'Delivered', delivered_at = now()
       FROM fulfillments.shipments fs
       JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
      WHERE fs.shipment_id = s.id AND f.order_id = $1`,
    [order.id]
  )
  await c.query(
    `UPDATE fulfillments.fulfillments
        SET status = 'PICKED_UP'
      WHERE order_id = $1
        AND method_id IN (SELECT id FROM fulfillments.methods WHERE category = 'PICKUP')`,
    [order.id]
  )
  await c.query(
    `INSERT INTO orders.transactions (order_id, total) VALUES ($1, 100)
       ON CONFLICT (order_id) DO UPDATE SET total = EXCLUDED.total`,
    [order.id]
  )
  await c.query(`UPDATE orders.orders SET spots_locked = true WHERE id = $1`, [order.id])
  assert.equal(await stateOf(c, order.id), 'Ready to Pay', 'the fixture order is not Ready to Pay')
}

export async function completed(c: PoolClient, order: BuiltOrder): Promise<void> {
  if (order.direction === 'sale') {
    await c.query(
      `UPDATE shipping.shipments s
          SET shipping_status = 'Delivered', delivered_at = now()
         FROM fulfillments.shipments fs
         JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
        WHERE fs.shipment_id = s.id AND f.order_id = $1`,
      [order.id]
    )
    await c.query(
      `INSERT INTO payments.intents (type, status, amount_expected, user_id, order_id)
       VALUES ('order', 'succeeded', 1, $1, $2)`,
      [order.user_id, order.id]
    )
  } else {
    await readyToPay(c, order)
    await c.query(
      `INSERT INTO payments.ledger (user_id, type, order_id, amount) VALUES ($1, 'Credit', $2, 100)`,
      [order.user_id, order.id]
    )
  }
  assert.equal(await stateOf(c, order.id), 'Completed', 'the fixture order is not Completed')
}

export async function cancelled(c: PoolClient, order: BuiltOrder): Promise<void> {
  await c.query(`UPDATE orders.orders SET cancelled_at = now() WHERE id = $1`, [order.id])
  assert.equal(await stateOf(c, order.id), 'Cancelled', 'the fixture order is not Cancelled')
}
