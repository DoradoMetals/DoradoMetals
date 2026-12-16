import * as shipmentsRepo from '#db/shipping/shipments/repo.ts'
import * as packagesRepo from '#db/shipping/packages/repo.ts'
import * as orderAddresses from '#db/orders/addresses/repo.ts'
import * as placeAddresses from '#db/places/addresses/repo.ts'
import * as locationsRepo from '#db/places/locations/repo.ts'
import * as lotsRepo from '#db/inventory/lots/repo.ts'
import * as orderLots from '#db/orders/lots/repo.ts'
import * as ordersRepo from '#db/orders/repo.ts'
import * as orderTransactions from '#db/orders/transactions/repo.ts'
import * as usersRepo from '#db/users/repo.ts'

import * as shipmentService from '#logistics/shipping/shipments/service.ts'
import * as pickupService from '#logistics/shipping/pickups/service.ts'
import * as carrierServices from '#logistics/shipping/services/service.ts'
import * as handoffsService from '#logistics/shipping/handoffs/service.ts'
import * as fulfillmentPickups from '#logistics/fulfillments/pickups/service.ts'
import * as shippingOps from '#logistics/shipping/operations/handler.ts'
import * as shippingOperations from '#logistics/shipping/operations/service.ts'
import * as rules from '#logistics/shipping/rules.ts'
import * as requests from '#providers/fedex/requests.ts'
import * as checkoutService from '#checkout/service.ts'
import * as pricing from '#pricing/index.ts'

import withTransaction from '#shared/db/withTransaction.ts'
import { attempt } from '#shared/attempt.ts'
import type { Executor } from '#shared/db/executor.ts'
import type {
  Address,
  CancelledLabelReason,
  CarrierPurchase,
  HoldAtLocation,
  Parcel,
  ParcelSchedule,
  ShipmentRead,
} from '@dorado/contracts'

export async function sealForPlacement(
  shipment_id: string,
  checkout_id: string,
  method_type: string | null,
  tx: Executor
): Promise<void> {
  const shipment = await shipmentsRepo.getOne(shipment_id, tx)
  rules.assertShipment(shipment, shipment_id)
  rules.assertParcelChosen(shipment, shipment_id)

  const service = await carrierServices.labelServiceFor(shipment.carrier_service_id!, tx)
  const quote = await pricing.priceCheckout(checkout_id, tx)
  const declaredValue = await carrierServices.clampInsuredValue(
    rules.declaredValue(quote.direction === 'purchase' ? quote.total : quote.item_total),
    service.code,
    null,
    tx
  )
  const handoff = rules.handoffFor(await handoffsService.getHandoffs(null, tx), method_type)
  rules.parcelFor(
    service,
    await packagesRepo.getOne(shipment.package_id!, tx),
    handoff,
    declaredValue,
    rules.parcelWeightLb(
      await checkoutService.lotsFor(checkout_id, tx),
      await packagesRepo.getOne(shipment.package_id!, tx)
    ),
    rules.scheduleOf(shipment.pickup_date, shipment.pickup_time)
  )

  await shipmentsRepo.update(
    shipment_id,
    {
      pickup_type: handoff.name,
      insured: declaredValue > 0,
      declared_value: declaredValue > 0 ? declaredValue : null,
    },
    tx
  )
}

async function lotsOf(order_id: string) {
  return await lotsRepo.getByIds((await orderLots.getFor(order_id)).map((row) => row.lot_id))
}

export async function labelShipment(shipment_id: string, buy = buyLabel): Promise<void> {
  const shipment = await shipmentsRepo.getOne(shipment_id)
  rules.assertShipment(shipment, shipment_id)
  if (rules.holdsCancelledNumber(shipment)) {
    const held = shipment.tracking_number!
    const retired = await withTransaction((tx) =>
      shipmentService.retire(shipment_id, held, 'cancelled', tx)
    )
    rules.assertRetired(retired, shipment_id, held)
  }
  await buy(shipment_id)
}

export async function voidAndRetire(
  shipment_id: string,
  tracking_number: string,
  reason: CancelledLabelReason,
  cancel: (tracking_number: string) => Promise<boolean> = voidTracking
): Promise<boolean> {
  if (!(await cancel(tracking_number))) return false
  return await withTransaction((tx) =>
    shipmentService.cancelLive(shipment_id, tracking_number, reason, tx)
  )
}

export async function voidLiveLabel(shipment_id: string): Promise<boolean> {
  const shipment = await shipmentsRepo.getOne(shipment_id)
  rules.assertShipment(shipment, shipment_id)
  if (!shipment.tracking_number) return false
  return await voidAndRetire(shipment_id, shipment.tracking_number, 'cancelled')
}

export async function buyLabel(shipment_id: string): Promise<void> {
  const shipment = await shipmentsRepo.getOne(shipment_id)
  rules.assertShipment(shipment, shipment_id)
  rules.assertUnlabelled(shipment.tracking_number, shipment_id)
  rules.assertUnclaimed(shipment.shipping_status, shipment_id)
  rules.assertParcelChosen(shipment, shipment_id)

  const link = await shipmentService.getOrderLink(shipment_id)
  rules.assertLabelledOrder(link, shipment_id)
  const { order_id } = link

  const handoff = (await handoffsService.getHandoffs()).find((h) => h.name === shipment.pickup_type)
  rules.assertHandoff(handoff, shipment_id)

  const parcel = rules.parcelFor(
    await carrierServices.labelServiceFor(shipment.carrier_service_id!),
    await packagesRepo.getOne(shipment.package_id!),
    handoff,
    shipment.declared_value ?? 0,
    rules.parcelWeightLb(await lotsOf(order_id), await boxOf(shipment.package_id)),
    rules.scheduleOf(shipment.pickup_date, shipment.pickup_time) ??
      rules.scheduleFromPickup((await fulfillmentPickups.forOrder(order_id))[0])
  )

  const shipper = await snapshotOf(order_id, shipment_id)
  const personName = await customerName(order_id)

  const netCharge = rules.quotedCharge(
    await shippingOperations.quoteRate(
      parcel.carrier_id,
      'Inbound',
      shipper,
      requests.rateParcel(parcel).pkg,
      requests.rateParcel(parcel).pickupType,
      requests.rateParcel(parcel).declaredValue
    ),
    parcel.serviceType
  )
  const request = requests.inboundLabelRequest(shipper, personName, parcel, await holdLocation())
  const purchase = await shippingOps.labelPurchase(parcel.carrier_id, undefined)

  await claim(shipment_id)
  const bought = await purchase(request)
  const label = await labelOf(shipment_id, bought)

  const recorded = await withTransaction(async (tx) => {
    const written = await shipmentService.recordLabel(
      shipment_id,
      bought.tracking_number,
      label,
      netCharge,
      tx
    )
    if (written) {
      await orderTransactions.update(
        order_id,
        { shipping: netCharge, shipping_service: parcel.serviceType },
        {},
        tx
      )
    }
    return written
  })
  const voided = recorded ? false : await voidBought(bought.tracking_number)
  rules.assertRecorded(recorded, voided, shipment_id)

  const schedule = parcel.schedule
  if (schedule) {
    await attempt(`carrier pickup for shipment ${shipment_id}`, () =>
      bookPickup(shipment_id, parcel, schedule, shipper, personName, bought.tracking_number)
    )
  }
}

export async function buyReturnLabel(shipment_id: string): Promise<void> {
  const shipment = await shipmentsRepo.getOne(shipment_id)
  rules.assertShipment(shipment, shipment_id)
  rules.assertUnlabelled(shipment.tracking_number, shipment_id)
  rules.assertUnclaimed(shipment.shipping_status, shipment_id)
  rules.assertParcelChosen(shipment, shipment_id)

  const link = await shipmentService.getOrderLink(shipment_id)
  rules.assertLabelledOrder(link, shipment_id)
  const { order_id } = link

  const service = await carrierServices.labelServiceFor(shipment.carrier_service_id!)
  const parcel = rules.parcelFor(
    service,
    await packagesRepo.getOne(shipment.package_id!),
    rules.handoffFor(await handoffsService.getHandoffs(), null),
    shipment.declared_value ?? 0,
    rules.parcelWeightLb(await lotsOf(order_id), await boxOf(shipment.package_id)),
    null
  )

  const request = requests.returnLabelRequest(
    await customerName(order_id),
    await snapshotOf(order_id, shipment_id),
    parcel,
    await holdLocation()
  )
  const purchase = await shippingOps.labelPurchase(parcel.carrier_id, undefined)

  await claim(shipment_id)
  const bought = await purchase(request)
  const label = await labelOf(shipment_id, bought)

  const recorded = await withTransaction((tx) =>
    shipmentService.recordLabel(shipment_id, bought.tracking_number, label, null, tx)
  )
  const voided = recorded ? false : await voidBought(bought.tracking_number)
  rules.assertRecorded(recorded, voided, shipment_id)
}

export const buyOutboundLabel = buyReturnLabel

export const voidTracking = shippingOperations.voidTracking

async function claim(shipment_id: string): Promise<void> {
  const claimed = await withTransaction((tx) => shipmentsRepo.claimForLabel(shipment_id, tx))
  rules.assertClaimed(claimed, shipment_id)
}

async function release(shipment_id: string): Promise<boolean> {
  return await withTransaction((tx) => shipmentsRepo.releaseClaim(shipment_id, tx))
}

export async function releaseClaim(shipment_id: string): Promise<ShipmentRead> {
  rules.assertShipment(await shipmentsRepo.getRead(shipment_id), shipment_id)
  rules.assertReleased(await release(shipment_id), shipment_id)
  const released = await shipmentsRepo.getRead(shipment_id)
  rules.assertShipment(released, shipment_id)
  return released
}

async function labelOf(shipment_id: string, bought: CarrierPurchase): Promise<Buffer> {
  if (rules.refused(bought)) await release(shipment_id)
  rules.assertBought(bought, shipment_id)
  return await shippingOperations.labelBufferOrVoid(bought, (tracking_number) =>
    voidUnfiled(shipment_id, tracking_number)
  )
}

async function voidUnfiled(
  shipment_id: string,
  tracking_number: string | null | undefined
): Promise<boolean> {
  if (!(await voidBought(tracking_number))) return false
  await release(shipment_id)
  return true
}

async function voidBought(tracking_number: string | null | undefined): Promise<boolean> {
  return tracking_number ? await voidTracking(tracking_number) : false
}

export async function returnDeclaredValue(
  order_id: string,
  order_total: number | null,
  service_code: string,
  executor?: Executor
): Promise<number> {
  const inbound = await shipmentService.getByOrder(order_id, executor)
  return await carrierServices.clampInsuredValue(
    rules.returnDeclaredValue(inbound?.declared_value, order_total),
    service_code
  )
}

async function bookPickup(
  shipment_id: string,
  parcel: Parcel,
  schedule: ParcelSchedule,
  shipper: Address,
  personName: string,
  tracking_number: string | null
): Promise<void> {
  const booking = await shippingOps.createPickup(
    parcel.carrier_id,
    undefined,
    requests.pickupRequest(shipper, personName, parcel, schedule, tracking_number)
  )
  await withTransaction((tx) =>
    pickupService.recordForShipment(
      shipment_id,
      schedule.date,
      schedule.time,
      booking.confirmationNumber,
      booking.location,
      tx
    )
  )
}

async function holdLocation(): Promise<HoldAtLocation> {
  const hold = await locationsRepo.defaultReturn()
  rules.assertReturnLocation(hold)
  return hold
}

async function boxOf(package_id: string | null) {
  return package_id === null ? undefined : await packagesRepo.getOne(package_id)
}

async function snapshotOf(order_id: string, shipment_id: string): Promise<Address> {
  const link = await orderAddresses.getFor(order_id)
  const address = link ? await placeAddresses.getOne(link.address_id) : undefined
  rules.assertAddress(address, `snapshot for shipment ${shipment_id}`)
  return address
}

async function customerName(order_id: string): Promise<string> {
  const user_id = await ordersRepo.ownerOf(order_id)
  if (!user_id) return ''
  return (await usersRepo.getOne(user_id))?.name ?? ''
}
