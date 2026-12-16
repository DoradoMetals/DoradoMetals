import type { PoolClient } from 'pg'

import * as ordersRepo from '#db/orders/repo.ts'
import * as orderLots from '#db/orders/lots/repo.ts'
import * as orderSpots from '#db/orders/spots/repo.ts'
import * as orderAddresses from '#db/orders/addresses/repo.ts'
import * as orderTransactions from '#db/orders/transactions/repo.ts'
import * as paymentMethods from '#db/payments/methods/repo.ts'
import * as intentsRepo from '#db/payments/intents/repo.ts'
import * as placeAddresses from '#db/places/addresses/repo.ts'
import * as usersRepo from '#db/users/repo.ts'

import * as addressService from '#accounts/places/addresses/service.ts'
import * as fulfillmentService from '#logistics/fulfillments/service.ts'
import * as checkoutService from '#checkout/service.ts'
import * as fulfillmentDrafts from '#logistics/fulfillments/drafts.ts'
import * as emailService from '#documents/emails/service.ts'
import * as taxService from '#pricing/sales-tax/service.ts'
import * as paymentsService from '#transactions/service.ts'
import * as assignments from '#crm/assignments/service.ts'
import * as credit from '#transactions/credit/service.ts'
import * as banks from '#transactions/banks/service.ts'
import * as funding from '#transactions/funding/service.ts'
import * as sweeps from '#transactions/sweeps.ts'
import * as stripeProvider from '#providers/stripe/stripe.ts'
import * as orderRead from '#orders/read.ts'
import * as rules from '#orders/rules.ts'
import * as orderSpotsService from '#orders/spots/service.ts'
import * as shippingLabels from '#logistics/shipping/labels.ts'
import * as pricing from '#pricing/index.ts'
import { linkAdminLots, retierPremiums } from '#orders/service.ts'

import withTransaction from '#shared/db/withTransaction.ts'
import { attempt } from '#shared/attempt.ts'
import type {
  AdminOrderCreate,
  AdminPayout,
  Checkout,
  Lot,
  OrderLot,
  OrderView,
  PaymentIntentFacts,
  SaleQuote,
  SoldLotPrice,
} from '@dorado/contracts'

export const LIVE = {
  buyLabel: shippingLabels.buyLabel,
  authorize,
  confirm: (order_id: string) => emailService.sendOrderPlacedConfirmation(order_id),
}

// creator_id is the employee placing a customer's checkout, NULL for an owner
// or the customer: when no assignee is inherited and no rule picks, the order
// is theirs (decision D2).
export async function place(
  checkout_id: string,
  world: typeof LIVE = LIVE,
  stamp?: (order_id: string, tx: PoolClient) => Promise<void>,
  creator_id: string | null = null
): Promise<OrderView> {
  const placed = await withTransaction(async (tx) => {
    const checkout = await checkoutService.lock(checkout_id, tx)
    rules.assertCheckout(checkout, checkout_id)
    await checkoutService.assertRealAccount(checkout.user_id, 'place an order', tx)
    rules.assertPlaceable(await checkoutService.missingFor(checkout_id, tx))
    const cart = await checkoutService.lotsFor(checkout_id, tx)
    return checkout.direction === 'sale'
      ? await placeSale(checkout, cart, stamp, creator_id, tx)
      : await placePurchase(checkout, cart, stamp, creator_id, tx)
  })

  const { shipment_id } = placed
  if (shipment_id) {
    await attempt(`label of shipment ${shipment_id}`, () => world.buyLabel(shipment_id))
  }
  if (placed.charge) await world.authorize(placed.charge.payment_intent_id, placed.charge.cents)
  if (placed.settled) await world.confirm(placed.order_id)

  const order = await orderRead.view(placed.order_id)
  rules.assertPlacedOrder(order, placed.order_id)
  return order
}

// The Create Order drawer's one call. An order with its lots, fulfillment and
// money is placed exactly as a checkout is; any other order is written bare
// with whatever was chosen, its lots linked, and the order screen asks for
// the rest (ruling 163).
export async function placeForAdmin(
  order: AdminOrderCreate,
  world: typeof LIVE = LIVE,
  creator_id: string | null = null
): Promise<OrderView> {
  rules.assertDecided(order)
  const payout = order.direction === 'purchase' ? order.payout : undefined

  const stamp = (order_id: string, tx: PoolClient) => stampAdminChoices(order_id, order, payout, tx)
  const order_id = rules.placesAsCheckout(order)
    ? (await place(await withTransaction((tx) => buildFor(order, tx)), world, stamp, creator_id))
        .order.id
    : await withTransaction(async (tx) => {
        const id = await writeBare(order, creator_id, tx)
        await stamp(id, tx)
        return id
      })
  const view = await orderRead.view(order_id)
  rules.assertPlacedOrder(view, order_id)
  return view
}

async function assertStaffChoices(order: AdminOrderCreate, tx: PoolClient): Promise<void> {
  await assignments.assertAssignable(order.assigned_to_id, 'order', null, tx)
  if (order.direction === 'purchase' && order.payout) {
    await assertPayable(order.user_id, order.payout, tx)
  }
}

async function assertPayable(user_id: string, payout: AdminPayout, tx: PoolClient): Promise<void> {
  rules.assertPayoutAccountNamed(payout)
  if (payout.bank_link_id) await banks.payoutAccount(user_id, payout.bank_link_id, tx)
  if (payout.funding_source_id) await funding.assertKnown(payout.funding_source_id, tx)
}

async function buildFor(order: AdminOrderCreate, tx: PoolClient): Promise<string> {
  const row = await checkoutService.holdFor(order.user_id, order.direction, tx)
  await assertStaffChoices(order, tx)
  await checkoutService.replaceLots(order.user_id, order.direction, order.lots, tx)

  const fulfillment = rules.requireChosen(order.fulfillment, 'fulfillment')
  const draft = await fulfillmentDrafts.createForCheckout(
    { checkout_id: row.id, method_id: fulfillment.method_id },
    order.user_id,
    true,
    tx
  )
  await fulfillmentService.patchChoices(draft.fulfillment.id, fulfillment.choices, tx)

  if (order.direction === 'purchase') {
    await checkoutService.saveLinkedPayout(
      order.user_id,
      rules.requireChosen(order.payout, 'payout'),
      tx
    )
  } else {
    await checkoutService.patchCheckout(
      order.user_id,
      'sale',
      {
        payment_method_id: order.payment_method_id,
        recipient_address_id: order.recipient_address_id,
      },
      tx
    )
  }
  return row.id
}

async function writeBare(
  order: AdminOrderCreate,
  creator_id: string | null,
  tx: PoolClient
): Promise<string> {
  const checkout = await checkoutService.holdFor(order.user_id, order.direction, tx)
  await assertStaffChoices(order, tx)
  const created = await ordersRepo.createForCheckout(checkout.id, tx)
  rules.assertPlacedOrder(created, checkout.id)
  // Ruling 156: the order takes its customer's assignee, else the order rule,
  // else its employee creator (decision D2).
  await assignments.autoAssign('order', created.id, tx, null, creator_id)
  if (order.lots.length > 0) await linkAdminLots(created.id, order.lots, tx)

  if (order.fulfillment) {
    const made = await fulfillmentService.createForOrder(
      created.id,
      order.fulfillment.method_id,
      tx
    )
    await fulfillmentService.patchChoices(made.fulfillment.id, order.fulfillment.choices, tx)
  }
  if (order.direction === 'purchase' && order.payout) {
    const saved = await checkoutService.saveLinkedPayout(order.user_id, order.payout, tx)
    await orderTransactions.create(
      { order_id: created.id, used_funds: false, payout_details_id: saved.payment_details_id },
      tx
    )
    await clearChoices(saved, tx)
  }
  if (order.direction === 'sale' && order.recipient_address_id) {
    const address_id = await addressService.snapshot(order.recipient_address_id, tx)
    if (address_id) {
      await orderAddresses.create(
        { order_id: created.id, address_id, source_address_id: order.recipient_address_id },
        tx
      )
    }
  }
  return created.id
}

async function stampAdminChoices(
  order_id: string,
  order: AdminOrderCreate,
  payout: AdminPayout | undefined,
  tx: PoolClient
): Promise<void> {
  // An owner's assignee overrides the auto-assign result, and leaves its own
  // crm.assignments row (ruling 156).
  if (order.assigned_to_id !== undefined) {
    const before = await ordersRepo.getOne(order_id, tx)
    await assignments.recordMove(
      'order',
      order_id,
      before?.assigned_to_id ?? null,
      { assigned_to_id: order.assigned_to_id },
      tx
    )
  }
  rules.assertWrittenOrder(
    await ordersRepo.update(
      order_id,
      {
        ...(order.notes !== undefined ? { notes: order.notes } : {}),
        ...(order.assigned_to_id !== undefined ? { assigned_to_id: order.assigned_to_id } : {}),
      },
      {},
      tx
    ),
    order_id
  )
  if (!payout) return
  await orderTransactions.update(
    order_id,
    {
      payout_bank_link_id: payout.bank_link_id ?? null,
      payout_funding_source_id: payout.funding_source_id ?? null,
    },
    {},
    tx
  )
}

async function writeOrder(
  checkout: Checkout,
  cart: Lot[],
  lines: (order_id: string, tx: PoolClient) => Promise<OrderLot[]>,
  creator_id: string | null,
  tx: PoolClient
): Promise<string> {
  const order = await ordersRepo.createForCheckout(checkout.id, tx)
  rules.assertPlacedOrder(order, checkout.id)
  const order_id = order.id
  // Ruling 156: the order takes its customer's assignee, else the order rule,
  // else its employee creator (decision D2).
  await assignments.autoAssign('order', order_id, tx, null, creator_id)

  const written = await lines(order_id, tx)
  rules.assertEveryLineCopied(written.length, cart.length, order_id)

  await retierPremiums(order_id, tx)

  rules.assertEveryMetalQuoted(
    cart.map((lot) => lot.metal_id),
    await orderSpots.freezeForOrder(order_id, tx)
  )

  await snapshotAddress(order_id, checkout, tx)
  await fulfillmentService.attachToOrder(checkout.fulfillment_id!, order_id, tx)
  return order_id
}

async function clearChoices(checkout: Checkout, tx: PoolClient): Promise<void> {
  await checkoutService.resetAfterOrder(checkout.user_id, checkout.direction, tx)
}

async function snapshotAddress(
  order_id: string,
  checkout: Checkout,
  tx: PoolClient
): Promise<void> {
  const source_address_id =
    checkout.recipient_address_id ??
    (await fulfillmentService.addressIdOf(checkout.fulfillment_id!, tx))
  if (!source_address_id) return
  const address_id = await addressService.snapshot(source_address_id, tx)
  if (!address_id) return
  await orderAddresses.create({ order_id, address_id, source_address_id }, tx)
}

async function placePurchase(
  checkout: Checkout,
  cart: Lot[],
  stamp: ((order_id: string, tx: PoolClient) => Promise<void>) | undefined,
  creator_id: string | null,
  tx: PoolClient
): Promise<{
  order_id: string
  shipment_id: string | null
  charge: { payment_intent_id: string; cents: number } | null
  settled: boolean
}> {
  const draft = rules.requireFreeFulfillmentDraft(
    await fulfillmentService.getById(checkout.fulfillment_id!, tx)
  )
  const shipment_id = fulfillmentService.buysLabel(draft.method)
    ? await fulfillmentService.shipmentIdOf(draft.fulfillment.id, tx)
    : null

  const payout_fee = rules.payoutFeeOf(
    await paymentMethods.listFor('purchase', tx),
    checkout.payment_method_id
  )

  const order_id = await writeOrder(
    checkout,
    cart,
    (id, client) => orderLots.createBought(id, checkout.id, client),
    creator_id,
    tx
  )
  rules.assertTotalsWritten(
    await orderTransactions.createForCheckout(order_id, checkout.id, payout_fee, tx),
    order_id
  )
  await orderSpotsService.applyLock(order_id, true, tx)
  if (stamp) await stamp(order_id, tx)

  if (shipment_id) {
    await shippingLabels.sealForPlacement(shipment_id, checkout.id, draft.method.type, tx)
  }
  await clearChoices(checkout, tx)
  await checkoutService.clearLots(checkout.user_id, 'purchase', tx)
  return { order_id, shipment_id, charge: null, settled: true }
}

async function placeSale(
  checkout: Checkout,
  cart: Lot[],
  stamp: ((order_id: string, tx: PoolClient) => Promise<void>) | undefined,
  creator_id: string | null,
  tx: PoolClient
): ReturnType<typeof placePurchase> {
  const address = rules.requireAddress(
    await placeAddresses.getOne(checkout.recipient_address_id!, tx),
    'delivery'
  )
  const priced = await saleQuoteOf(checkout.id, tx)
  const intent =
    rules.chargeCents(priced.post_charges_amount) > 0
      ? await openIntentFor(checkout.user_id, tx)
      : null
  // A cancel released the earlier order's credit: price again.
  const quote = intent?.order_id ? await saleQuoteOf(checkout.id, tx) : priced

  const cents = rules.chargeCents(quote.post_charges_amount)
  const card = cents > 0 ? cardFor(intent, cents) : null
  const settled = rules.settlesAtPlacement(cents, card?.settled === true)
  if (quote.pre_charges_amount > 0) {
    rules.assertCreditCovers(
      await usersRepo.balanceForUpdate(checkout.user_id, tx),
      quote.pre_charges_amount
    )
  }

  const lines: SoldLotPrice[] = quote.items.map((line) => ({
    lot_id: line.id,
    premium: line.premium,
    sales_tax: line.sales_tax_rate,
  }))

  const id = await writeOrder(
    checkout,
    cart,
    (order, client) => orderLots.createSold(order, checkout.id, lines, client),
    creator_id,
    tx
  )
  if (stamp) await stamp(id, tx)
  await orderSpotsService.applyLock(id, true, tx)
  await orderTransactions.create(
    {
      order_id: id,
      total: quote.order_total,
      shipping: quote.shipping_charge,
      shipping_service: quote.shipping_service ?? undefined,
      funds: quote.pre_charges_amount,
      post_charges_amount: quote.post_charges_amount,
      subject_to_charges_amount: quote.subject_to_charges_amount,
      used_funds: quote.pre_charges_amount > 0,
      items: quote.item_total,
      base_total: quote.base_total,
      surcharge: quote.charges_amount,
      sales_tax: quote.sales_tax,
    },
    tx
  )

  if (quote.pre_charges_amount > 0) {
    await credit.reserve(checkout.user_id, quote.pre_charges_amount, id, tx)
    if (settled) {
      await credit.settleReservation(id, tx)
    }
  }
  await taxService.updateStateSalesTax(quote.sales_tax, quote.item_total, address.state, tx)
  if (card) await paymentsService.attachOrder(card.payment_intent_id, id, tx)
  await clearChoices(checkout, tx)

  const charge =
    card && !card.amount_fixed ? { payment_intent_id: card.payment_intent_id, cents } : null
  return { order_id: id, shipment_id: null, charge, settled }
}

async function saleQuoteOf(checkout_id: string, tx: PoolClient): Promise<SaleQuote> {
  const quote = await pricing.priceCheckout(checkout_id, tx)
  rules.assertSaleQuote(quote, checkout_id)
  return quote
}

async function openIntentFor(user_id: string, tx: PoolClient): Promise<PaymentIntentFacts> {
  const intent = await openIntentOf(user_id, tx)
  rules.assertOpenIntent(intent)
  rules.assertIntentLive(intent.payment_status)

  const verdict = rules.attachmentVerdict(intent)
  rules.assertAttachable(verdict)
  const superseded = verdict === 'supersede' ? intent.order_id : null
  if (superseded) {
    await sweeps.cancelPendingSale(superseded, tx)
    await paymentsService.attachOrder(intent.payment_intent_id, null, tx)
  }
  return intent
}

function cardFor(
  intent: PaymentIntentFacts | null,
  cents: number
): { payment_intent_id: string; settled: boolean; amount_fixed: boolean } {
  rules.assertAboveStripeMinimum(cents)
  rules.assertOpenIntent(intent)
  const amount_fixed = rules.isSettled(intent.payment_status)
  if (amount_fixed) rules.assertRepairable(intent, cents)
  const settled = intent.payment_status === 'succeeded'
  return { payment_intent_id: intent.payment_intent_id, settled, amount_fixed }
}

// The open intent, read again under the lock of the order it names.
async function openIntentOf(
  user_id: string,
  tx: PoolClient
): Promise<PaymentIntentFacts | undefined> {
  const seen = await intentsRepo.findOpenForUser(user_id, tx)
  if (!seen?.order_id) return seen
  await ordersRepo.lock(seen.order_id, tx)
  return await intentsRepo.findOpenForUser(user_id, tx)
}

async function authorize(payment_intent_id: string, cents: number): Promise<void> {
  const updated = await stripeProvider.updateIntent(payment_intent_id, { amount: cents })
  await withTransaction((tx) => paymentsService.updateFromProvider(updated, tx))
}
