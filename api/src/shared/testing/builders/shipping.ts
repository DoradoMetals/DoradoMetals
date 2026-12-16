import type { PoolClient } from 'pg'
import * as shipments from '#db/shipping/shipments/repo.ts'
import * as fulfillments from '#db/fulfillments/repo.ts'
import * as fulfillmentShipments from '#db/fulfillments/shipments/repo.ts'
import {
  carrierServiceId,
  packageId,
  fulfillmentMethodId,
  shipmentDirection,
} from '#shared/testing/builders/reference.ts'
import { aTag } from '#shared/testing/builders/ids.ts'
import type { BuiltOrder } from '#shared/testing/builders/orders.ts'
import type { CancelledLabelReason } from '@dorado/contracts'

export type BuiltShipment = {
  id: string
  order_id: string
  fulfillment_id: string
  tracking_number: string
  carrier_service_id: string
  package_id: string
}

export type ShipmentOptions = {
  tracking_number?: string
  shipping_status?: string | null
  method?: string
  fulfillment_status?: string
  cost?: number | null
  insured?: boolean | null
  declared_value?: number | null
  label?: string | null
  label_type?: string | null
  pickup_type?: string | null
  fulfillment_id?: string
}

type ShipmentOrder = BuiltOrder | { id: string; direction: 'purchase' | 'sale' }

export async function aShipment(
  c: PoolClient,
  order: ShipmentOrder,
  options: ShipmentOptions = {}
): Promise<BuiltShipment> {
  const built = await aParcel(
    c,
    order,
    options,
    (id) => options.tracking_number ?? `7941${id.replace(/-/g, '').slice(0, 8)}`
  )
  return { ...built, tracking_number: built.tracking_number! }
}

export async function anUnlabelledShipment(
  c: PoolClient,
  order: ShipmentOrder,
  options: Omit<ShipmentOptions, 'tracking_number'> = {}
): Promise<Omit<BuiltShipment, 'tracking_number'> & { tracking_number: null }> {
  const built = await aParcel(c, order, options, () => null)
  return { ...built, tracking_number: null }
}

async function aParcel(
  c: PoolClient,
  order: ShipmentOrder,
  options: Omit<ShipmentOptions, 'tracking_number'>,
  numberFor: (id: string) => string | null
): Promise<Omit<BuiltShipment, 'tracking_number'> & { tracking_number: string | null }> {
  const carrier_service_id = await carrierServiceId(c)
  const package_id = await packageId(c)
  const id = await shipments.create(
    {
      direction: shipmentDirection(order.direction),
      shipping_status: options.shipping_status ?? 'Label Created',
      label: options.label ?? null,
      label_type: options.label_type ?? null,
      pickup_type: options.pickup_type ?? null,
      package_id,
      carrier_service_id,
      cost: options.cost ?? 24.5,
      insured: options.insured ?? true,
      declared_value: options.declared_value ?? 2500,
    },
    c
  )

  const tracking_number = numberFor(id)
  if (tracking_number !== null) await shipments.update(id, { tracking_number }, c)

  const fulfillment_id = options.fulfillment_id ?? (await aFulfillment(c, order, options))
  await fulfillmentShipments.create({ fulfillment_id, shipment_id: id }, c)

  return { id, order_id: order.id, fulfillment_id, tracking_number, carrier_service_id, package_id }
}

async function aFulfillment(
  c: PoolClient,
  order: ShipmentOrder,
  options: Omit<ShipmentOptions, 'tracking_number'>
): Promise<string> {
  const method_id = await fulfillmentMethodId(
    c,
    options.method ?? 'CARRIER DROPOFF',
    order.direction
  )
  const fulfillment = await fulfillments.create(
    order.id,
    method_id,
    options.fulfillment_status ?? 'PENDING',
    c
  )
  return fulfillment!.id
}

export type ScanOptions = { status: string; time: string; location?: string | null }

// The scans of one label: the live label's when `cancelled_label_id` is null.
export async function someScans(
  c: PoolClient,
  shipment_id: string,
  scans: ScanOptions[],
  cancelled_label_id: string | null = null
): Promise<void> {
  if (!scans.length) return
  await c.query(
    `INSERT INTO shipping.tracking (shipment_id, cancelled_label_id, status, location, time)
     SELECT $1, $2, t.status, t.location, t.time
       FROM UNNEST($3::text[], $4::text[], $5::timestamptz[]) AS t(status, location, time)`,
    [
      shipment_id,
      cancelled_label_id,
      scans.map((s) => s.status),
      scans.map((s) => s.location ?? null),
      scans.map((s) => s.time),
    ]
  )
}

export type CancelledLabelOptions = {
  tracking_number?: string
  reason?: CancelledLabelReason
  label?: string | null
  label_type?: string | null
  cancelled_at?: string | null
  scans?: ScanOptions[]
}

export type BuiltCancelledLabel = { id: string; shipment_id: string; tracking_number: string }

// A label retired before the test: `label` is text whose bytes are the file.
export async function aCancelledLabel(
  c: PoolClient,
  shipment: { id: string; carrier_service_id: string | null },
  options: CancelledLabelOptions = {}
): Promise<BuiltCancelledLabel> {
  const tracking_number = options.tracking_number ?? `7942${aTag()}`
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO shipping.cancelled_labels
       (shipment_id, tracking_number, label, label_type, carrier_service_id, reason, cancelled_at)
     VALUES ($1, $2, convert_to($3::text, 'UTF8'), $4, $5, $6,
             COALESCE($7::timestamptz, now()))
     RETURNING id`,
    [
      shipment.id,
      tracking_number,
      options.label ?? null,
      options.label_type ?? null,
      shipment.carrier_service_id,
      options.reason ?? 'cancelled',
      options.cancelled_at ?? null,
    ]
  )
  const id = rows[0]!.id
  await someScans(c, shipment.id, options.scans ?? [], id)
  return { id, shipment_id: shipment.id, tracking_number }
}
