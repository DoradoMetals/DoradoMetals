import * as shipmentsService from '#logistics/shipping/shipments/service.ts'
import withTransaction from '#shared/db/withTransaction.ts'
import * as rules from '#logistics/shipping/rules.ts'
import type { ShipmentPatch } from '@dorado/contracts'

export async function patchShipment(
  shipmentId: string,
  body: ShipmentPatch
): Promise<{ success: true }> {
  rules.assertPatchNamesAField(body)
  const { carrier_service_id } = body

  await withTransaction(async (tx) => {
    const shipment = await shipmentsService.lock(shipmentId, tx)
    rules.assertShipment(shipment, shipmentId)
    if (carrier_service_id === undefined) return
    rules.assertAwaitingTracking(shipment, shipmentId)
    rules.assertUnclaimed(shipment.shipping_status, shipmentId)
    await shipmentsService.update(shipmentId, { carrier_service_id }, tx)
  })

  return { success: true }
}
