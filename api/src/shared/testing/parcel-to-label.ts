import type { PoolClient } from 'pg'
import {
  aUser,
  anAdmin,
  anAddress,
  anOrder,
  carrierServiceId,
  packageId,
} from '#shared/testing/builders/index.ts'
import * as shipmentService from '#logistics/shipping/shipments/service.ts'
import * as servicesService from '#logistics/shipping/services/service.ts'

// A purchase order with a parcel ready for a label; a test takes one thing away.

export type ParcelOptions = {
  direction?: 'Inbound' | 'Return'
  handoff?: 'Store Dropoff' | 'Carrier Pickup'
  address?: boolean
}

export async function aParcelToLabel(c: PoolClient, options: ParcelOptions = {}) {
  const { direction = 'Inbound', handoff = 'Store Dropoff', address = true } = options
  const customer = await aUser(c, { name: 'Label Claim Seller' })
  const staff = await anAdmin(c)
  const place = await anAddress(c, customer)
  const plan = anOrder(c, customer, { direction: 'purchase' })
    .withLots(1, { pre_melt: 20, unit: 'g' })
    .withTotals({})
  const order = await (address ? plan.withAddress(place) : plan)
  const carrier_service_id = await carrierServiceId(c)
  const package_id = await packageId(c)

  const shipment = await shipmentService.create(order.id, direction, c)
  if (!shipment) throw new Error('fixture: the shipment shell was not created')
  await shipmentService.update(
    shipment.id,
    {
      package_id,
      carrier_service_id,
      pickup_type: handoff,
      ...(handoff === 'Carrier Pickup'
        ? { pickup_date: '2026-09-15', pickup_time: '10:30:00' }
        : {}),
    },
    c
  )
  const service = await servicesService.labelServiceFor(carrier_service_id, c)
  return {
    customer,
    staff,
    order_id: order.id,
    shipment_id: shipment.id,
    carrier_service_id,
    package_id,
    service_code: service.code,
  }
}

export async function shipmentRowOf(c: PoolClient, id: string) {
  const { rows } = await c.query(`SELECT * FROM shipping.shipments WHERE id = $1`, [id])
  const { updated_at: _updated, ...row } = rows[0] ?? {}
  return row
}

export const statusOf = async (c: PoolClient, id: string): Promise<string | null> =>
  (await shipmentRowOf(c, id)).shipping_status ?? null

export async function chargeOf(c: PoolClient, order_id: string) {
  const { rows } = await c.query(
    `SELECT shipping, shipping_service FROM orders.transactions WHERE order_id = $1`,
    [order_id]
  )
  return rows
}

export async function pickupsOf(c: PoolClient, shipment_id: string) {
  const { rows } = await c.query(
    `SELECT confirmation_number, status FROM shipping.pickups WHERE shipment_id = $1`,
    [shipment_id]
  )
  return rows
}

export async function fulfillmentRowOf(c: PoolClient, shipment_id: string) {
  const { rows } = await c.query(
    `SELECT f.* FROM fulfillments.fulfillments f
       JOIN fulfillments.shipments fs ON fs.fulfillment_id = f.id
      WHERE fs.shipment_id = $1`,
    [shipment_id]
  )
  return rows[0] ?? {}
}

export async function setFulfillmentStatus(c: PoolClient, shipment_id: string, status: string) {
  await c.query(
    `UPDATE fulfillments.fulfillments f SET status = $2
       FROM fulfillments.shipments fs
      WHERE fs.fulfillment_id = f.id AND fs.shipment_id = $1`,
    [shipment_id, status]
  )
}
