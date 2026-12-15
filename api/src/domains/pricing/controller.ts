import { isStaff } from '#shared/middleware/authMiddleware.ts'
import {
  Direction,
  OrderPreviewBody,
  OrderQuoteBody,
  ProductQuoteBody,
  RefiningQuoteBody,
  SelectionQuery,
} from '@dorado/contracts'
import { asyncHandler } from '#shared/middleware/asyncHandler.ts'
import { callerId } from '#shared/http/caller.ts'
import { manyStrings, oneString } from '#shared/http/query.ts'
import { parseStrict, uuidValue } from '#shared/http/validate.ts'
import * as pricing from '#pricing/index.ts'
import * as checkoutService from '#checkout/service.ts'

export const catalogQuote = asyncHandler(async (req, res) => {
  const body = parseStrict(ProductQuoteBody, req.body, 'quotes/catalog body')
  res.status(200).json(await pricing.priceProduct(body.bullion_id, body.side, body.quantity ?? 1))
})

export const checkoutQuote = asyncHandler(async (req, res) => {
  const direction = parseStrict(Direction, oneString(req.query.direction), 'direction')
  const named = req.query.user_id ?? ''
  const subject = await checkoutService.resolveSubject(
    callerId(req),
    isStaff(req),
    named === '' ? undefined : uuidValue(named, 'user_id')
  )
  const basket = await checkoutService.getRowFor(subject, direction)
  res.status(200).json(await pricing.priceCheckout(basket.id))
})

export const orderQuote = asyncHandler(async (req, res) => {
  const body = parseStrict(OrderQuoteBody, req.body, 'quotes/order body')
  res.status(200).json(await pricing.priceOrder(body.order_id))
})

export const refiningOrderQuote = asyncHandler(async (req, res) => {
  const body = parseStrict(RefiningQuoteBody, req.body, 'quotes/refining_order body')
  res.status(200).json(await pricing.priceRefiningOrder(body.refining_order_id))
})

export const profitBreakdown = asyncHandler(async (req, res) => {
  const body = parseStrict(OrderQuoteBody, req.body, 'quotes/profit_breakdown body')
  res.status(200).json(await pricing.profitBreakdown(body.order_id))
})

export const selectionSummary = asyncHandler(async (req, res) => {
  const { order_ids } = parseStrict(
    SelectionQuery,
    { order_ids: manyStrings(req.query.order_ids) ?? [] },
    'pricing/selection query'
  )
  res.status(200).json(await pricing.selectionSummary(order_ids))
})

export const orderPreview = asyncHandler(async (req, res) => {
  const body = parseStrict(OrderPreviewBody, req.body, 'pricing/preview body')
  res.status(200).json(await pricing.previewOrder(body))
})
