import { OpenPayoutBody, PayoutPatch, SendPayoutBody } from '@dorado/contracts'
import { isOwner } from '#shared/middleware/authMiddleware.ts'
import { asyncHandler } from '#shared/middleware/asyncHandler.ts'
import { parseStrict, strictBody, uuidParam } from '#shared/http/validate.ts'
import { oneString } from '#shared/http/query.ts'
import { refuseWith } from '#shared/http/refuse.ts'
import * as payouts from '#transactions/payouts/service.ts'

export const openPayout = asyncHandler(async (req, res) => {
  const body = parseStrict(OpenPayoutBody, req.body, 'payments/payouts body')
  return res.status(201).json(await payouts.openPayout(body, req.sessionId ?? null, isOwner(req)))
})

export const getPayout = asyncHandler(async (req, res) => {
  return res.json(await payouts.getPayout(uuidParam(req, 'id')))
})

export const sendPayout = asyncHandler(async (req, res) => {
  const body = parseStrict(SendPayoutBody, req.body ?? {}, 'payments/payouts send body')
  return res.json(
    await payouts.sendPayout(uuidParam(req, 'id'), body, req.sessionId ?? null, isOwner(req))
  )
})

export const patchPayout = asyncHandler(async (req, res) => {
  const changes = strictBody(PayoutPatch, req.body)
  return res.json(
    await payouts.patchPayout(uuidParam(req, 'id'), changes, req.sessionId ?? null, isOwner(req))
  )
})

export const listPayTo = asyncHandler(async (req, res) => {
  const user_id = oneString(req.query.user_id)
  if (!user_id) return refuseWith(400, '"user_id" is required')
  return res.json(await payouts.payTo(user_id))
})
