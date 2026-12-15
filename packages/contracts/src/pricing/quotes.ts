import { z } from 'zod/v4'
import { Uuid } from '../uuid.js'
import { Direction } from '../orders/enums.js'
import { Bullion } from '../products/bullion.js'
import { Checkout } from '../checkout/checkouts.js'
import { Lot } from '../inventory/lots.js'
import { AdminLot, Order } from '../orders/orders.js'
import { OrderLot } from '../orders/lots.js'
import { OrderSpot } from '../orders/spots.js'
import { Metal } from '../metals/metals.js'
import { EstimateItem } from '../leads/estimate_items.js'
import { Lead } from '../leads/leads.js'
import { SpotPrice } from '../spots/spots.js'

export const PriceSide = z.enum(['ask', 'bid'])
export type PriceSide = z.infer<typeof PriceSide>

export const PriceKind = z.enum(['product', 'scrap'])
export type PriceKind = z.infer<typeof PriceKind>

export const PaymentSurface = z.enum(['card', 'credit'])
export type PaymentSurface = z.infer<typeof PaymentSurface>

export const QuoteSpotState = z.object({
  metal_id: Metal.shape.id,
  state: SpotPrice.shape.state,
  last_tick_at: SpotPrice.shape.last_tick_at,
})
export type QuoteSpotState = z.infer<typeof QuoteSpotState>

export const ProductQuote = z.object({
  bullion_id: Bullion.shape.id,
  side: PriceSide,
  spots_at: z.string(),
  quantity: z.number(),
  metal_id: Bullion.shape.metal_id,
  content: Bullion.shape.content,
  premium: z.number(),
  unit_price: z.number(),
  line_total: z.number(),
  spot_states: z.array(QuoteSpotState),
})
export type ProductQuote = z.infer<typeof ProductQuote>

export const ProductQuoteBody = z
  .object({
    bullion_id: Bullion.shape.id,
    side: PriceSide,
    quantity: z.number().positive().optional(),
  })
  .strict()
export type ProductQuoteBody = z.infer<typeof ProductQuoteBody>

export const PurchaseQuoteLine = z.object({
  id: Lot.shape.id,
  kind: PriceKind,
  metal_id: Metal.shape.id.nullable(),
  content: z.number(),
  quantity: z.number(),
  premium: z.number(),
  unit_price: z.number(),
  line_total: z.number(),
})
export type PurchaseQuoteLine = z.infer<typeof PurchaseQuoteLine>

export const PurchaseQuote = z.object({
  direction: z.literal('purchase'),
  checkout_id: Checkout.shape.id,
  spots_at: z.string(),
  items: z.array(PurchaseQuoteLine),
  spot_states: z.array(QuoteSpotState),
  unpriceable: z.array(Lot.shape.id),
  scrap_total: z.number(),
  bullion_total: z.number(),
  total: z.number(),
  shipping_charge: z.number(),
  payout_charge: z.number(),
  declared_value: z.number(),
  estimated_payout: z.number(),
})
export type PurchaseQuote = z.infer<typeof PurchaseQuote>

export const SaleQuoteLine = z.object({
  id: Lot.shape.id,
  kind: PriceKind,
  bullion_id: Bullion.shape.id.nullable(),
  metal_id: Metal.shape.id.nullable(),
  content: z.number(),
  quantity: z.number(),
  premium: z.number(),
  unit_ask: z.number(),
  line_total: z.number(),
  sales_tax_rate: z.number(),
  sales_tax: z.number(),
})
export type SaleQuoteLine = z.infer<typeof SaleQuoteLine>

export const SaleQuote = z.object({
  direction: z.literal('sale'),
  checkout_id: Checkout.shape.id,
  spots_at: z.string(),
  items: z.array(SaleQuoteLine),
  spot_states: z.array(QuoteSpotState),
  unpriceable: z.array(Lot.shape.id),
  item_total: z.number(),
  shipping_charge: z.number(),
  shipping_service: z.string().nullable(),
  sales_tax: z.number(),
  sales_tax_state: z.string().nullable(),
  base_total: z.number(),
  beginning_funds: z.number(),
  ending_funds: z.number(),
  pre_charges_amount: z.number(),
  subject_to_charges_amount: z.number(),
  charges_amount: z.number(),
  post_charges_amount: z.number(),
  order_total: z.number(),
  payment_surface: PaymentSurface,
})
export type SaleQuote = z.infer<typeof SaleQuote>

export const CheckoutQuote = z.discriminatedUnion('direction', [PurchaseQuote, SaleQuote])
export type CheckoutQuote = z.infer<typeof CheckoutQuote>

export const OrderPricingLine = z.object({
  id: OrderLot.shape.id,
  kind: PriceKind,
  metal_id: Metal.shape.id,
  content: z.number(),
  quantity: z.number(),
  premium: z.number(),
  retier_premium: z.number().nullable(),
  unit_price: z.number(),
  line_total: z.number(),
  spot: OrderSpot.shape.bid.nullable(),
  fine: z.number(),
  oz_price: z.number(),
})
export type OrderPricingLine = z.infer<typeof OrderPricingLine>

export const OrderPricingSpot = QuoteSpotState.extend({
  metal_id: OrderSpot.shape.metal_id,
  bid: OrderSpot.shape.bid,
  ask: OrderSpot.shape.ask,
})
export type OrderPricingSpot = z.infer<typeof OrderPricingSpot>

export const OrderPricing = z.object({
  order_id: Order.shape.id,
  direction: Direction,
  spots_at: z.string(),
  spots_locked: z.boolean(),
  items: z.array(OrderPricingLine),
  spots: z.array(OrderPricingSpot),
  unpriceable: z.array(OrderLot.shape.id),
  scrap_total: z.number(),
  bullion_total: z.number(),
  items_total: z.number(),
  shipping_charge: z.number(),
  payout_fee: z.number(),
  sales_tax: z.number(),
  credit_applied: z.number(),
  total: z.number(),
  card_fee: z.number(),
  total_charged: z.number(),
  declared_value: z.number(),
  refunded_total: z.number(),
})
export type OrderPricing = z.infer<typeof OrderPricing>

export const RefiningPricingLine = z.object({
  lot_id: Lot.shape.id,
  reference: z.string(),
  product_name: z.string().nullable(),
  form: z.string(),
  metal_id: Metal.shape.id,
  line_reference: Lot.shape.line_reference,
  content: z.number().nullable(),
  quantity: z.number(),
  premium: z.number().nullable(),
  settled_spot: z.number().nullable(),
  settled_at: z.string().nullable(),
  price: z.number().nullable(),
})
export type RefiningPricingLine = z.infer<typeof RefiningPricingLine>

export const RefiningPricing = z.object({
  refining_order_id: Uuid,
  direction: z.string(),
  settlement_type: z.string(),
  spots_at: z.string(),
  lots: z.array(RefiningPricingLine),
  expected_settlement: z.number().nullable(),
  settled_amount: z.number().nullable(),
  fee: z.number().nullable(),
  shipping: z.number().nullable(),
  payment_charge: z.number().nullable(),
  pool_remediation: z.number().nullable(),
  pool_oz_remediated: z.number().nullable(),
  total: z.number().nullable(),
})
export type RefiningPricing = z.infer<typeof RefiningPricing>

export const RefiningQuoteBody = z
  .object({
    refining_order_id: Uuid,
  })
  .strict()
export type RefiningQuoteBody = z.infer<typeof RefiningQuoteBody>

export const LeadEstimateLine = z.object({
  id: EstimateItem.shape.id,
  kind: z.string(),
  metal_id: EstimateItem.shape.metal_id,
  purity: z.number(),
  content: z.number(),
  premium: z.number(),
  value: z.number(),
})
export type LeadEstimateLine = z.infer<typeof LeadEstimateLine>

export const LeadEstimate = z.object({
  lead_id: Lead.shape.id,
  spots_at: z.string(),
  items: z.array(LeadEstimateLine),
  spot_states: z.array(QuoteSpotState),
  unpriceable: z.array(EstimateItem.shape.id),
  total: z.number(),
})
export type LeadEstimate = z.infer<typeof LeadEstimate>

export const LeadEstimateTotal = z.object({
  lead_id: Lead.shape.id,
  total: z.number(),
})
export type LeadEstimateTotal = z.infer<typeof LeadEstimateTotal>

export const SelectionFineOz = z.object({ metal_id: Lot.shape.metal_id, oz: z.number() })
export type SelectionFineOz = z.infer<typeof SelectionFineOz>

export const SelectionSummary = z.object({
  order_count: z.number().int(),
  lot_count: z.number().int(),
  estimated_value: z.number(),
  fine_oz: z.array(SelectionFineOz),
})
export type SelectionSummary = z.infer<typeof SelectionSummary>

export const SelectionQuery = z
  .object({ order_ids: z.array(Order.shape.id).min(1).max(500) })
  .strict()
export type SelectionQuery = z.infer<typeof SelectionQuery>

// The Create Order drawer's estimate (ruling 158): the drawer's lot inputs, or
// the selected on-hand lots, priced at the live spot without writing a row. A
// Refiner Purchase has nothing to price (ruling 159), so it is not a kind.
export const OrderPreviewKind = z.enum(['customer_purchase', 'customer_sale', 'refiner_sale'])
export type OrderPreviewKind = z.infer<typeof OrderPreviewKind>

export const OrderPreviewBody = z.discriminatedUnion('kind', [
  z
    .object({
      kind: OrderPreviewKind.extract(['customer_purchase']),
      user_id: Order.shape.user_id.unwrap(),
    })
    .extend({ lots: z.array(AdminLot) })
    .strict(),
  z
    .object({
      kind: OrderPreviewKind.extract(['customer_sale']),
      user_id: Order.shape.user_id.unwrap(),
    })
    .extend({ lots: z.array(AdminLot) })
    .strict(),
  z
    .object({ kind: OrderPreviewKind.extract(['refiner_sale']) })
    .extend({ lot_ids: z.array(Lot.shape.id) })
    .strict(),
])
export type OrderPreviewBody = z.infer<typeof OrderPreviewBody>

export const OrderPreviewSpot = z.object({ metal_id: Metal.shape.id, spot: z.number() })
export type OrderPreviewSpot = z.infer<typeof OrderPreviewSpot>

export const OrderPreviewLine = z.object({
  position: z.number().int(),
  lot_id: Lot.shape.id.nullable(),
  metal_id: Metal.shape.id,
  spot: z.number(),
  fine_oz: z.number(),
  metal_value: z.number(),
  premium: z.number(),
  total: z.number(),
})
export type OrderPreviewLine = z.infer<typeof OrderPreviewLine>

export const OrderPreviewFine = z.object({ metal_id: Metal.shape.id, oz: z.number() })
export type OrderPreviewFine = z.infer<typeof OrderPreviewFine>

export const OrderPreview = z.object({
  kind: OrderPreviewKind,
  spots_at: z.string().nullable(),
  spots: z.array(OrderPreviewSpot),
  lines: z.array(OrderPreviewLine),
  fine_oz: z.array(OrderPreviewFine),
  metal_value: z.number(),
  total: z.number(),
  credit_applied: z.number(),
  total_due: z.number(),
})
export type OrderPreview = z.infer<typeof OrderPreview>
