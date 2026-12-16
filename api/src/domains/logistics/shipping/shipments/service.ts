import * as shipments from '#db/shipping/shipments/repo.ts'
import * as cancelledLabels from '#db/shipping/cancelled-labels/repo.ts'
import * as fulfillmentLinks from '#db/fulfillments/shipments/repo.ts'
import * as fulfillmentsRepo from '#db/fulfillments/repo.ts'
import * as fulfillmentService from '#logistics/fulfillments/service.ts'
import * as fulfillmentShipments from '#logistics/fulfillments/shipments/service.ts'
import * as orders from '#db/orders/repo.ts'
import * as rules from '#logistics/shipping/rules.ts'
import type { Executor } from '#shared/db/executor.ts'
import type {
  CancelledLabelRead,
  CancelledLabelReason,
  Direction,
  OrderViewShipment,
  ShipmentDirection,
  ShipmentWrite,
} from '@dorado/contracts'

export async function getAll(executor?: Executor): Promise<OrderViewShipment[]> {
  return await shipments.getAll(executor)
}

export async function getById(id: string, executor?: Executor): Promise<OrderViewShipment | null> {
  return (await shipments.getOne(id, executor)) ?? null
}

export async function getByOrder(
  order_id: string,
  executor?: Executor
): Promise<OrderViewShipment | null> {
  const fulfillment = await fulfillmentsRepo.getByOrder(order_id, executor)
  if (!fulfillment) return null

  const [link] = await fulfillmentLinks.getFor(fulfillment.id, executor)
  if (!link) return null

  return await getById(link.shipment_id, executor)
}

export async function getOrderLink(
  shipment_id: string,
  executor?: Executor
): Promise<{ order_id: string; direction: Direction } | null> {
  const [link] = await fulfillmentLinks.getByShipment([shipment_id], executor)
  if (!link) return null
  const fulfillment = await fulfillmentsRepo.getOne(link.fulfillment_id, executor)
  if (!fulfillment?.order_id) return null
  const direction = await orders.directionOf(fulfillment.order_id, executor)
  if (!direction) return null
  return { order_id: fulfillment.order_id, direction }
}

export async function create(
  order_id: string | null,
  direction: ShipmentDirection,
  tx: Executor
): Promise<OrderViewShipment | null> {
  const id = await shipments.create({ direction }, tx)

  if (order_id) {
    const orderDirection = await orders.directionOf(order_id, tx)
    rules.assertOrderForShipment(orderDirection, order_id)
    const fulfillment = await fulfillmentService.chooseDefault(
      order_id,
      orderDirection,
      'SHIPMENT',
      tx
    )
    await fulfillmentShipments.link(fulfillment.fulfillment.id, id, {}, tx)
  }

  return await getById(id, tx)
}

export async function returnLeg(
  order_id: string,
  patch: ShipmentWrite,
  tx: Executor
): Promise<string | null> {
  const category = await fulfillmentService.categoryOfOrder(order_id, tx)
  rules.assertHandoverKnown(category, order_id)
  if (category !== 'SHIPMENT') return null

  const existing = await returnLegOf(order_id, tx)
  rules.assertReturnNotBought(existing?.tracking_number, order_id)
  const shipment_id = existing?.id ?? (await shipments.create({ direction: 'Return' }, tx))
  if (!existing) await fulfillmentService.linkReturn(order_id, shipment_id, tx)

  await shipments.update(shipment_id, patch, tx)
  return shipment_id
}

export async function returnLegOf(
  order_id: string,
  executor?: Executor
): Promise<OrderViewShipment | null> {
  const fulfillment = await fulfillmentsRepo.getByOrder(order_id, executor)
  if (!fulfillment) return null
  const links = await fulfillmentLinks.getFor(fulfillment.id, executor)
  const legs = await shipments.getMany(
    links.map((l) => l.shipment_id),
    executor
  )
  return legs.find((s) => s.direction === 'Return') ?? null
}

export async function update(
  id: string,
  patch: ShipmentWrite,
  tx: Executor
): Promise<OrderViewShipment | null> {
  const written = await shipments.update(id, patch, tx)
  if (!written) return null

  if (patch.shipping_status) await followStatus(id, patch.shipping_status, tx)

  return await getById(id, tx)
}

export async function recordLabel(
  id: string,
  tracking_number: string | null,
  label: Uint8Array,
  cost: number | null,
  tx: Executor
): Promise<boolean> {
  if (!(await shipments.recordLabel(id, tracking_number, label, cost, tx))) return false
  await followStatus(id, 'Label Created', tx)
  return true
}

async function followStatus(id: string, shipping_status: string, tx: Executor): Promise<void> {
  const [link] = await fulfillmentLinks.getByShipment([id], tx)
  if (!link) return
  await fulfillmentService.setStatus(
    link.fulfillment_id,
    shipping_status === 'Delivered' ? 'COMPLETED' : 'PENDING',
    tx
  )
}

export async function setChargeForOrder(
  orderId: string,
  cost: number | null,
  tx: Executor
): Promise<string[]> {
  return await shipments.setChargeForOrder(orderId, cost, tx)
}

export async function lock(id: string, tx: Executor): Promise<OrderViewShipment | null> {
  return (await shipments.lock(id, tx)) ?? null
}

export async function retire(
  id: string,
  tracking_number: string,
  reason: CancelledLabelReason,
  tx: Executor
): Promise<boolean> {
  return await cancelledLabels.retire(id, tracking_number, reason, tx)
}

export async function cancelLive(
  id: string,
  tracking_number: string,
  reason: CancelledLabelReason,
  tx: Executor
): Promise<boolean> {
  if (!(await retire(id, tracking_number, reason, tx))) return false
  await update(id, { shipping_status: 'Cancelled' }, tx)
  return true
}

export async function recordNumber(
  id: string,
  tracking_number: string,
  tx: Executor
): Promise<boolean> {
  const shipment = await lock(id, tx)
  rules.assertShipment(shipment, id)
  const live = shipment.tracking_number
  if (live === tracking_number) return false
  if (live) rules.assertRetired(await retire(id, live, 'edited', tx), id, live)
  await update(id, { tracking_number }, tx)
  return true
}

export async function cancelledLabel(
  id: string,
  label_id: string,
  executor?: Executor
): Promise<CancelledLabelRead> {
  const label = await cancelledLabels.getOne(label_id, executor)
  rules.assertCancelledLabelOf(label, id, label_id)
  return label
}

export async function remove(id: string, tx: Executor): Promise<boolean> {
  rules.assertNoCancelledLabel(await cancelledLabels.listFor(id, tx), id)
  await fulfillmentLinks.removeByShipment(id, tx)
  await shipments.remove(id, tx)
  return true
}
