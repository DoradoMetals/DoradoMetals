import * as addressService from '#accounts/places/addresses/service.ts'
import * as locationService from '#accounts/places/locations/service.ts'
import * as checkoutService from '#checkout/service.ts'
import * as fulfillmentService from '#logistics/fulfillments/service.ts'
import * as methodService from '#logistics/fulfillments/methods/service.ts'
import * as handoffsService from '#logistics/shipping/handoffs/service.ts'
import * as rules from '#logistics/fulfillments/rules.ts'
import type { Executor } from '#shared/db/executor.ts'
import type {
  Direction,
  FulfillmentCreateBody,
  FulfillmentPatchBody,
  FulfillmentView,
} from '@dorado/contracts'

async function methodFor(
  { method_id, handoff_code }: Omit<FulfillmentCreateBody, 'checkout_id'>,
  direction: Direction,
  executor?: Executor,
  include_hidden = false
): Promise<string> {
  if (method_id) {
    await methodService.assertOffered(method_id, direction, executor, include_hidden)
    return method_id
  }
  if (!handoff_code) {
    return (await methodService.getDefault(direction, 'SHIPMENT', executor)).id
  }
  const handoff = (await handoffsService.getHandoffs(null, executor)).find(
    (h) => h.code === handoff_code
  )
  rules.assertHandoff(handoff, handoff_code)
  const type = rules.methodTypeFor(handoff)
  const offered = await methodService.listAvailable(direction, executor)
  const chosen = offered.find((m) => m.type === type)?.id
  rules.assertOfferedType(chosen, type, direction)
  return chosen
}

export async function createForCheckout(
  body: FulfillmentCreateBody,
  caller_id: string,
  is_staff: boolean,
  tx: Executor
): Promise<FulfillmentView> {
  rules.assertCheckoutSubject(body.checkout_id)
  const checkout_id = body.checkout_id
  const row = await checkoutService.lock(checkout_id, tx)
  rules.assertFulfillment(row, checkout_id)
  rules.assertOwnedDraft(row.user_id, is_staff ? row.user_id : caller_id, checkout_id)

  const direction = row.direction
  const method_id = await methodFor(body, direction, tx, is_staff)

  if (row.fulfillment_id) {
    return await withDefaultAddress(
      await fulfillmentService.setMethod(row.fulfillment_id, method_id, tx),
      row.user_id,
      tx
    )
  }
  const draft = await fulfillmentService.createDraft(method_id, direction, tx, is_staff)
  await checkoutService.attachFulfillment(row.id, draft.fulfillment.id, tx)
  return await withDefaultAddress(draft, row.user_id, tx)
}

async function assertCustomerLocation(
  direction: Direction,
  location_id: string | null,
  fulfillment_id: string,
  tx: Executor
): Promise<void> {
  rules.assertCustomerNamesOffice(direction, fulfillment_id)
  if (location_id === null) return
  rules.assertOffice(await locationService.isOffice(location_id, tx), location_id)
}

export async function patchChoices(
  id: string,
  body: FulfillmentPatchBody,
  is_staff: boolean,
  tx: Executor
): Promise<FulfillmentView> {
  const holder = await checkoutService.lockHolderOf(id, tx)
  rules.assertCustomerDraft(is_staff, holder !== undefined, id)
  if (holder && !is_staff && 'direct' in body && body.direct.location_id !== undefined) {
    await assertCustomerLocation(holder.direction, body.direct.location_id, id, tx)
  }
  return await fulfillmentService.patchChoices(id, body, tx)
}

async function withDefaultAddress(
  view: FulfillmentView,
  user_id: string,
  executor?: Executor
): Promise<FulfillmentView> {
  const category = view.method.category
  if (category === 'DIRECT') return view
  if (category === 'SHIPMENT' && view.parcel?.shipper_address_id) return view
  if (category === 'PICKUP' && view.pickup?.pickup_address_id) return view

  const book = await addressService.list(user_id, executor)
  const preferred =
    book.find((e) => e.user_address.default_shipping && e.address.is_valid) ??
    book.find((e) => e.address.is_valid)
  if (!preferred) return view

  return await fulfillmentService.patchChoices(
    view.fulfillment.id,
    category === 'SHIPMENT'
      ? { shipment: { shipper_address_id: preferred.address.id } }
      : { pickup: { pickup_address_id: preferred.address.id } },
    executor
  )
}
