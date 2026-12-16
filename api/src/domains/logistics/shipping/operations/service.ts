import withTransaction from '#shared/db/withTransaction.ts'
import * as shipmentRepo from '#logistics/shipping/shipments/service.ts'
import * as trackingRepo from '#logistics/shipping/tracking/service.ts'
import * as shipmentView from '#logistics/shipping/shipments/view.ts'
import * as pickupRepo from '#logistics/shipping/pickups/service.ts'
import * as servicesRepo from '#db/shipping/services/repo.ts'
import * as addressesRepo from '#db/places/addresses/repo.ts'
import * as packagesRepo from '#db/shipping/packages/repo.ts'
import * as checkoutService from '#checkout/service.ts'
import * as pricing from '#pricing/index.ts'
import * as fulfillmentService from '#logistics/fulfillments/service.ts'
import * as carrierServices from '#logistics/shipping/services/service.ts'
import * as shippingRules from '#logistics/shipping/rules.ts'
import * as handoffsService from '#logistics/shipping/handoffs/service.ts'
import * as shippingHandler from '#logistics/shipping/operations/handler.ts'
import * as emails from '#documents/emails/service.ts'
import { carrierIdOr } from '#logistics/shipping/operations/resolver.ts'
import * as locationsRepo from '#db/places/locations/repo.ts'
import { DORADO_ADDRESS } from '#providers/fedex/constants.ts'
import { attempt } from '#shared/attempt.ts'
import type { OrderViewShipment as ShipmentRow } from '@dorado/contracts'
import type { ParsedTracking } from '#providers/fedex/utils/parsing.ts'
type RatesInput = Parameters<typeof shippingHandler.getRates>[2]
import type { ShipmentPickup } from '@dorado/contracts'
import type { Executor } from '#shared/db/executor.ts'
import type {
  CancelledLabelRead,
  CarrierLabel,
  CheckoutRate,
  Direction,
  Shipment,
  ShipmentView,
  ShippingCancelLabelBody,
  ShippingCancelPickupBody,
  ShippingCheckPickupBody,
  ShippingGetLocationsBody,
  ShippingValidateAddressBody,
} from '@dorado/contracts'

async function requireAddress(address_id: string) {
  const address = await addressesRepo.getOne(address_id)
  shippingRules.assertAddress(address, address_id)
  return address
}

const carrierVoid = (carrier_id: string | undefined) => async (trackingNumber: string) => {
  await shippingHandler.cancelLabel(await carrierIdOr(carrier_id), undefined, { trackingNumber })
}

export async function cancelLabel(
  { shipment_id, carrier_id }: ShippingCancelLabelBody,
  cancel: (tracking_number: string) => Promise<void> = carrierVoid(carrier_id)
): Promise<ShipmentRow | null> {
  const shipment = await shipmentRepo.getById(shipment_id)
  shippingRules.assertShipment(shipment, shipment_id)
  shippingRules.assertLiveLabel(shipment.tracking_number, shipment_id)
  const voided = shipment.tracking_number

  await cancel(voided)

  return await withTransaction(async (tx) => {
    const retired = await shipmentRepo.cancelLive(shipment.id, voided, 'cancelled', tx)
    shippingRules.assertRetired(retired, shipment.id, voided)
    return await shipmentRepo.getById(shipment.id, tx)
  })
}

export async function getTracking(
  shipment_id: string,
  isStaff: boolean,
  fetchTracking?: (shipment: ShipmentRow, client?: Executor) => Promise<ParsedTracking>
): Promise<ShipmentView | null> {
  const shipment = await shipmentRepo.getById(shipment_id)
  shippingRules.assertShipment(shipment, shipment_id)
  if (!shippingRules.holdsLiveLabel(shipment)) {
    return await shipmentView.getById(shipment_id, isStaff)
  }

  if (await refreshTracking(shipment, fetchTracking)) await notifyOnScan(shipment_id)
  return await shipmentView.getById(shipment_id, isStaff)
}

export async function trackCancelledLabel(
  shipment_id: string,
  label_id: string,
  isStaff: boolean,
  fetchTracking?: (label: CancelledLabelRead) => Promise<ParsedTracking>
): Promise<ShipmentView | null> {
  const label = await shipmentRepo.cancelledLabel(shipment_id, label_id)

  let trackingInfo: ParsedTracking
  if (fetchTracking) {
    trackingInfo = await fetchTracking(label)
  } else {
    const carrier_id = await carrierOf(label.carrier_service_id)
    shippingRules.assertCarrier(carrier_id, shipment_id)
    trackingInfo = await shippingHandler.getTracking(carrier_id, undefined, {
      tracking_number: label.tracking_number,
    })
  }

  if (trackingInfo.scanEvents?.length) {
    await withTransaction(async (tx) => {
      await shipmentRepo.lock(shipment_id, tx)
      await trackingRepo.replaceEvents(trackingInfo.scanEvents, shipment_id, label.id, tx)
    })
  }
  return await shipmentView.getById(shipment_id, isStaff)
}

async function carrierOf(carrier_service_id: string | null): Promise<string | null> {
  const service = carrier_service_id ? await servicesRepo.getOne(carrier_service_id) : undefined
  return service?.carrier_id ?? null
}

async function notifyOnScan(shipment_id: string): Promise<void> {
  const link = await shipmentRepo.getOrderLink(shipment_id)
  if (!link?.order_id) return
  await emails.sendShipmentSent(link.order_id)
  await emails.sendShipmentReceived(link.order_id)
}

async function refreshTracking(
  shipment: ShipmentRow,
  fetchTracking?: (shipment: ShipmentRow, client?: Executor) => Promise<ParsedTracking>
): Promise<boolean> {
  const shipment_id = shipment.id
  let trackingInfo: ParsedTracking
  if (fetchTracking) {
    trackingInfo = await fetchTracking(shipment)
  } else {
    const carrier_id = await carrierOf(shipment.carrier_service_id)
    shippingRules.assertCarrier(carrier_id, shipment_id)
    trackingInfo = await shippingHandler.getTracking(carrier_id, undefined, {
      tracking_number: shipment.tracking_number,
    })
  }

  if (!trackingInfo.scanEvents?.length) return true

  return await withTransaction(async (tx) => {
    const locked = await shipmentRepo.lock(shipment_id, tx)
    if (!shippingRules.holdsNumber(locked, shipment.tracking_number)) return false

    await trackingRepo.replaceEvents(trackingInfo.scanEvents, shipment_id, null, tx)

    await shipmentRepo.update(
      shipment_id,
      {
        shipping_status: trackingInfo.latestStatus ?? locked.shipping_status,
        est_delivery:
          trackingInfo.estimatedDeliveryTime === 'TBD' ? null : trackingInfo.estimatedDeliveryTime,
        delivered_at: trackingInfo.deliveredAt,
      },
      tx
    )
    return true
  })
}

export async function quoteRate(
  carrier_id: string | null,
  shippingType: unknown,
  address: RatesInput['shipperAddress'],
  pkg: RatesInput['pkg'],
  pickupType: RatesInput['pickupType'],
  declaredValue: RatesInput['declaredValue']
): Promise<ReturnType<typeof shippingHandler.getRates>> {
  shippingRules.assertShippingType(shippingType)
  const inbound = shippingType === 'Inbound'
  const hold = await locationsRepo.defaultReturn()
  shippingRules.assertReturnLocation(hold)
  const shipperAddress: RatesInput['shipperAddress'] = inbound ? address : DORADO_ADDRESS
  const recipientAddress: RatesInput['recipientAddress'] = inbound ? hold.address : address

  return shippingHandler.getRates(await carrierIdOr(carrier_id), undefined, {
    shipperAddress,
    recipientAddress,
    pkg,
    pickupType,
    declaredValue,
  })
}

export async function getFulfillmentRates(fulfillment_id: string): Promise<CheckoutRate[]> {
  const view = await fulfillmentService.getById(fulfillment_id)
  shippingRules.assertRatableFulfillment(view, fulfillment_id)
  const parcel = view.parcel
  shippingRules.assertRatableParcel(parcel, fulfillment_id)

  const checkout = await checkoutService.ownerOfFulfillment(fulfillment_id)
  shippingRules.assertRatableCheckout(checkout, fulfillment_id)
  const cart = await checkoutService.lotsFor(checkout.id)
  shippingRules.assertRatableCart(cart.length)

  shippingRules.assertPackageChosen(parcel.package_id)
  const box = await packagesRepo.getOne(parcel.package_id)
  shippingRules.assertPackage(box, parcel.package_id)
  const weight = shippingRules.parcelWeightLb(cart, box)

  const inbound = parcel.direction === 'Inbound'
  const address_id = inbound ? parcel.shipper_address_id : parcel.recipient_address_id
  shippingRules.assertAddressChosen(address_id)
  const address = await requireAddress(address_id)

  const quote = await pricing.priceCheckout(checkout.id)
  const total = inbound && quote.direction === 'purchase' ? quote.total : 0
  const declaredValue = await carrierServices.clampInsuredValue(shippingRules.declaredValue(total))

  const handoff = shippingRules.handoffFor(await handoffsService.getHandoffs(), view.method.type)

  const quoted = await quoteRate(
    null,
    inbound ? 'Inbound' : 'Outbound',
    address,
    {
      weight: { units: 'LB', value: weight },
      dimensions: {
        length: Number(box.length),
        width: Number(box.width),
        height: Number(box.height),
        units: 'IN',
      },
    },
    handoff.code,
    declaredValue > 0 ? { amount: declaredValue, currency: 'USD' } : undefined
  )

  return shippingRules.offeredRates(
    quoted,
    await carrierServices.getOfferedServices(null),
    parcel.carrier_service_id
  )
}

export async function validateAddress(
  body: ShippingValidateAddressBody
): Promise<ReturnType<typeof shippingHandler.validateAddress>> {
  const address = await requireAddress(body.address_id)
  return shippingHandler.validateAddress(await carrierIdOr(body.carrier_id), undefined, { address })
}

export async function checkPickup(
  body: ShippingCheckPickupBody
): Promise<ReturnType<typeof shippingHandler.checkPickup>> {
  const address = await requireAddress(body.address_id)
  const readyAt = new Date(body.readyDate)
  shippingRules.assertReadyDate(readyAt)
  return shippingHandler.checkPickup(await carrierIdOr(body.carrier_id), undefined, {
    pickupAddress: address,
    code: body.code,
    readyDate: readyAt,
  })
}

export async function getLocations(
  body: ShippingGetLocationsBody
): Promise<ReturnType<typeof shippingHandler.getLocations>> {
  const address = await requireAddress(body.address_id)
  return shippingHandler.getLocations(await carrierIdOr(body.carrier_id), undefined, {
    address,
    radiusMiles: body.radius_miles,
    maxResults: body.max_results,
  })
}

export async function cancelPickup({
  pickup_id,
  carrier_id,
}: ShippingCancelPickupBody): Promise<ShipmentPickup | null> {
  const pickup = await pickupRepo.getById(pickup_id)
  shippingRules.assertPickup(pickup, pickup_id)

  const requestedAt = pickup.requested_at as Date | string | null
  const parcel = pickup.shipment_id ? await shipmentRepo.getById(pickup.shipment_id) : null
  const pickupDate = shippingRules.pickupDateFor(parcel?.pickup_date, requestedAt)

  await shippingHandler.cancelPickup(await carrierIdOr(carrier_id), undefined, {
    confirmationCode:
      pickup.confirmation_number === null ? null : String(pickup.confirmation_number),
    pickupDate,
    location: pickup.location,
  })

  return await withTransaction((tx) =>
    pickupRepo.update(
      pickup.id,
      {
        requested_at: requestedAt,
        status: 'canceled',
        confirmation_number: pickup.confirmation_number,
        location: pickup.location,
      },
      tx
    )
  )
}

export async function voidLabel(trackingNumber: string | undefined | null): Promise<void> {
  if (!trackingNumber) return
  await attempt(`ORPHANED SHIPPING LABEL ${trackingNumber}`, async () =>
    shippingHandler.cancelLabel(await carrierIdOr(null), undefined, { trackingNumber })
  )
}

export async function voidTracking(trackingNumber: string): Promise<boolean> {
  const voided = await attempt(`VOID SHIPPING LABEL ${trackingNumber}`, async () => {
    await shippingHandler.cancelLabel(await carrierIdOr(null), undefined, { trackingNumber })
    return true
  })
  return voided === true
}

export async function labelBufferOrVoid(
  labelData: CarrierLabel,
  cancel: (trackingNumber: string | null | undefined) => Promise<boolean | void> = voidLabel
): Promise<Buffer> {
  const voided = labelData.labelFile ? false : await cancel(labelData.tracking_number)
  shippingRules.assertLabelFile(labelData.labelFile, voided === true)
  return Buffer.from(labelData.labelFile, 'base64')
}
