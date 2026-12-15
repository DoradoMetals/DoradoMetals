import query from '#shared/db/query.ts'
import { expression, sqlFrom } from '#shared/db/sql.ts'
import type { Executor } from '#shared/db/executor.ts'
import type { LeadSortDirection, OrderPreviewBody } from '@dorado/contracts'
import {
  CheckoutQuote,
  Direction,
  LeadEstimate,
  LeadEstimateTotal,
  OrderPreview,
  OrderPricing,
  ProductQuote,
  PriceSide,
  ProfitBreakdown,
  PurchaseQuote,
  RatePayView,
  RefiningPricing,
  SaleQuote,
  SelectionSummary,
} from '@dorado/contracts'

const sql = sqlFrom(import.meta.dirname)

export const ORDER_VALUE = expression(sql('order_value'))
export const LOT_VALUE = expression(sql('lot_value'))
export const LOT_FINE_OZ = expression(sql('lot_fine_oz'))
const RATE_BAND = expression(sql('rate_band'))
const withBand = (text: string): string => text.replaceAll('/*__rate_band__*/', RATE_BAND)
const SELECTION_SQL = sql('selection').replaceAll('/*__order_estimated_value__*/', ORDER_VALUE)
const PURCHASE_QUOTE_SQL = withBand(sql('purchase_quote'))
const ORDER_PRICING_SQL = withBand(sql('order_pricing'))
const PROFIT_BREAKDOWN_SQL = withBand(sql('profit_breakdown'))
const LEAD_ESTIMATE_SQL = withBand(sql('lead_estimate'))
const LEAD_ESTIMATE_TOTALS_SQL = withBand(sql('lead_estimate_totals'))
const ORDER_PREVIEW_SQL = withBand(sql('order_preview'))

export async function directionOf(
  checkout_id: string,
  executor?: Executor
): Promise<Direction | undefined> {
  const { rows } = await query<{ direction: Direction }>(sql('direction'), [checkout_id], executor)
  return rows[0] ? Direction.parse(rows[0].direction) : undefined
}

export async function productQuote(
  bullion_id: string,
  side: PriceSide,
  quantity: number,
  executor?: Executor
): Promise<ProductQuote | undefined> {
  const { rows } = await query<{ quote: unknown }>(
    sql('product_quote'),
    [bullion_id, side, quantity],
    executor
  )
  return rows[0] ? ProductQuote.parse(rows[0].quote) : undefined
}

export async function purchaseQuote(
  checkout_id: string,
  executor?: Executor
): Promise<CheckoutQuote | undefined> {
  const { rows } = await query<{ quote: unknown }>(PURCHASE_QUOTE_SQL, [checkout_id], executor)
  return rows[0] ? PurchaseQuote.parse(rows[0].quote) : undefined
}

export async function saleQuote(
  checkout_id: string,
  executor?: Executor
): Promise<CheckoutQuote | undefined> {
  const { rows } = await query<{ quote: unknown }>(sql('sale_quote'), [checkout_id], executor)
  return rows[0] ? SaleQuote.parse(rows[0].quote) : undefined
}

export async function orderPricing(
  order_id: string,
  executor?: Executor
): Promise<OrderPricing | undefined> {
  const { rows } = await query<{ pricing: unknown }>(ORDER_PRICING_SQL, [order_id], executor)
  return rows[0] ? OrderPricing.parse(rows[0].pricing) : undefined
}

export async function profitBreakdown(
  order_id: string,
  executor?: Executor
): Promise<ProfitBreakdown | undefined> {
  const { rows } = await query<{ breakdown: unknown }>(PROFIT_BREAKDOWN_SQL, [order_id], executor)
  return rows[0] ? ProfitBreakdown.parse(rows[0].breakdown) : undefined
}

export async function refiningPricing(
  refining_order_id: string,
  executor?: Executor
): Promise<RefiningPricing | undefined> {
  const { rows } = await query<{ pricing: unknown }>(
    sql('refining_pricing'),
    [refining_order_id],
    executor
  )
  return rows[0] ? RefiningPricing.parse(rows[0].pricing) : undefined
}

export async function leadEstimate(
  lead_id: string,
  executor?: Executor
): Promise<LeadEstimate | undefined> {
  const { rows } = await query<{ estimate: unknown }>(LEAD_ESTIMATE_SQL, [lead_id], executor)
  return rows[0] ? LeadEstimate.parse(rows[0].estimate) : undefined
}

export async function leadEstimateTotals(
  lead_ids: readonly string[],
  executor?: Executor
): Promise<LeadEstimateTotal[]> {
  const { rows } = await query(LEAD_ESTIMATE_TOTALS_SQL, [lead_ids], executor)
  return rows.map((row) => LeadEstimateTotal.parse(row))
}

export async function leadEstimateRank(
  lead_ids: readonly string[],
  direction: LeadSortDirection,
  executor?: Executor
): Promise<string[]> {
  const text = sql('lead_estimate_rank').replace(
    '/*__lead_estimate_totals__*/',
    expression(LEAD_ESTIMATE_TOTALS_SQL)
  )
  const { rows } = await query<{ lead_ids: string[] }>(text, [lead_ids, direction], executor)
  return rows[0]?.lead_ids ?? []
}

export async function ratePay(
  unit: string,
  metal_id: string | null,
  executor?: Executor
): Promise<RatePayView> {
  const { rows } = await query<{ view: unknown }>(sql('rate_pay'), [unit, metal_id], executor)
  return RatePayView.parse(rows[0]?.view)
}

export async function selection(
  order_ids: readonly string[],
  executor?: Executor
): Promise<SelectionSummary> {
  const { rows } = await query<{ selection: unknown }>(SELECTION_SQL, [order_ids], executor)
  return SelectionSummary.parse(rows[0]?.selection)
}

export async function orderPreview(
  body: OrderPreviewBody,
  executor?: Executor
): Promise<OrderPreview> {
  const { rows } = await query<{ preview: unknown }>(
    ORDER_PREVIEW_SQL,
    [
      body.kind,
      'user_id' in body ? body.user_id : null,
      'lots' in body ? JSON.stringify(body.lots) : null,
      'lot_ids' in body ? body.lot_ids : null,
    ],
    executor
  )
  return OrderPreview.parse(rows[0]?.preview)
}
