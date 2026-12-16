import type { PoolClient } from 'pg'
import * as checkouts from '#db/checkout/checkouts/repo.ts'
import * as fulfillments from '#db/fulfillments/repo.ts'
import * as dropoffs from '#db/fulfillments/dropoffs/repo.ts'
import * as methods from '#db/fulfillments/methods/repo.ts'
import { aCart } from '#shared/testing/builders/checkout.ts'
import { aHandover } from '#shared/testing/builders/fulfillments.ts'
import { anOrder, type BuiltOrder } from '#shared/testing/builders/orders.ts'
import { anAddress } from '#shared/testing/builders/places.ts'
import { carrierServiceId, packageId } from '#shared/testing/builders/reference.ts'
import { aUser, type BuiltUser } from '#shared/testing/builders/users.ts'
import type { Direction } from '@dorado/contracts'

export type Category = 'SHIPMENT' | 'PICKUP' | 'DIRECT'

export const START = '2026-10-01T15:00:00.000Z'
export const END = '2026-10-01T16:00:00.000Z'

const METHOD_OF: Record<Category, string> = {
  SHIPMENT: 'CARRIER DROPOFF',
  PICKUP: 'PICKUP',
  DIRECT: 'APPOINTMENT',
}

const SALE_SHIPMENT = 'DROPSHIP'

// A checkout of the person holds the fulfillment.
export async function aDraftOf(
  c: PoolClient,
  person: BuiltUser,
  category: Category,
  direction: Direction = 'purchase'
): Promise<{ fulfillment_id: string; checkout_id: string }> {
  const cart = await aCart(c, person, { direction })
  const method =
    direction === 'sale' && category === 'SHIPMENT' ? SALE_SHIPMENT : METHOD_OF[category]
  const view = await aHandover(c, cart.id, { method, direction })
  return { fulfillment_id: view.fulfillment.id, checkout_id: cart.id }
}

// A checkout of the person holds a fulfillment whose method is the drop-off.
export async function aDropoffDraftOf(
  c: PoolClient,
  person: BuiltUser
): Promise<{ fulfillment_id: string; checkout_id: string }> {
  const method = await methods.getDropoff(c)
  if (!method) throw new Error('the drop-off method is not seeded')
  const cart = await aCart(c, person, { direction: 'purchase' })
  const draft = await fulfillments.createDraft(method.id, c)
  await dropoffs.create({ fulfillment_id: draft.id }, c)
  await checkouts.update(cart.id, { fulfillment_id: draft.id }, c)
  return { fulfillment_id: draft.id, checkout_id: cart.id }
}

// An order holds the fulfillment and no checkout does, as placement leaves it.
export async function aPlacedOf(
  c: PoolClient,
  person: BuiltUser,
  category: Category
): Promise<{ fulfillment_id: string; order: BuiltOrder }> {
  const address = await anAddress(c, person)
  const order = await anOrder(c, person, { direction: 'purchase' })
    .withLots(1)
    .withAddress(address)
    .withFulfillment(METHOD_OF[category])
  await checkouts.update(order.checkout_id, { fulfillment_id: null }, c)
  const row = await fulfillments.getByOrder(order.id, c)
  if (!row) throw new Error(`order ${order.id} was built with no fulfillment`)
  return { fulfillment_id: row.id, order }
}

// The fulfillment and every detail row it holds, whole, as stored.
export async function storedChoices(c: PoolClient, fulfillment_id: string) {
  const rowsOf = async (sql: string): Promise<Record<string, unknown>[]> =>
    (await c.query(sql, [fulfillment_id])).rows
  const [links, shipment, pickup, direct, dropoff] = [
    await rowsOf(`SELECT * FROM fulfillments.shipments WHERE fulfillment_id = $1 ORDER BY id`),
    await rowsOf(
      `SELECT s.* FROM shipping.shipments s
         JOIN fulfillments.shipments fs ON fs.shipment_id = s.id
        WHERE fs.fulfillment_id = $1 ORDER BY s.id`
    ),
    await rowsOf(`SELECT * FROM fulfillments.pickups WHERE fulfillment_id = $1`),
    await rowsOf(`SELECT * FROM fulfillments.directs WHERE fulfillment_id = $1`),
    await rowsOf(`SELECT * FROM fulfillments.dropoffs WHERE fulfillment_id = $1`),
  ]
  return {
    fulfillment: (await fulfillments.getOne(fulfillment_id, c)) ?? null,
    links,
    shipment: shipment[0] ?? null,
    pickup: pickup[0] ?? null,
    direct: direct[0] ?? null,
    dropoff: dropoff[0] ?? null,
  }
}

export async function aLocationId(c: PoolClient): Promise<string> {
  const { rows } = await c.query<{ id: string }>(
    'SELECT id FROM places.locations ORDER BY id LIMIT 1'
  )
  if (!rows[0]) throw new Error('places.locations holds no office')
  return rows[0].id
}

export async function anEmployeeRowId(c: PoolClient): Promise<string> {
  const user = await aUser(c, { role: 'employee' })
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO auth.employees (user_id, role, enabled) VALUES ($1, 'agent', true) RETURNING id`,
    [user.id]
  )
  return rows[0]!.id
}

// A body a customer may send on a purchase draft, with no staff key in it.
export async function aCustomerBody(
  c: PoolClient,
  person: BuiltUser,
  category: Category
): Promise<Record<string, Record<string, string>>> {
  if (category === 'SHIPMENT') {
    return {
      shipment: {
        shipper_address_id: (await anAddress(c, person, { default_shipping: false })).id,
        package_id: await packageId(c, 'Small Box'),
        carrier_service_id: await carrierServiceId(c, 'Express Saver'),
      },
    }
  }
  if (category === 'PICKUP') {
    const address = await anAddress(c, person, { default_shipping: false })
    return { pickup: { pickup_address_id: address.id, start_time: START } }
  }
  return { direct: { start_time: START } }
}

export function shapeOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shapeOf)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, inner]) => [key, shapeOf(inner)])
    )
  }
  return typeof value
}
