import { ChargePatch, OpenChargeBody, RequestChargeBody } from '@dorado/contracts'
import { isOwner } from '#shared/middleware/authMiddleware.ts'
import { asyncHandler } from '#shared/middleware/asyncHandler.ts'
import { parseStrict, strictBody, uuidParam } from '#shared/http/validate.ts'
import * as charges from '#transactions/charges/service.ts'

export const openCharge = asyncHandler(async (req, res) => {
  const body = parseStrict(OpenChargeBody, req.body, 'payments/charges body')
  return res.status(201).json(await charges.openCharge(body))
})

export const getCharge = asyncHandler(async (req, res) => {
  return res.json(await charges.getCharge(uuidParam(req, 'id')))
})

export const requestCharge = asyncHandler(async (req, res) => {
  const body = parseStrict(RequestChargeBody, req.body, 'payments/charges request body')
  return res.json(
    await charges.requestCharge(
      uuidParam(req, 'id'),
      body.bank_link_id,
      { override_reason: body.override_reason },
      req.sessionId ?? null,
      isOwner(req)
    )
  )
})

export const patchCharge = asyncHandler(async (req, res) => {
  const changes = strictBody(ChargePatch, req.body)
  return res.json(
    await charges.patchCharge(uuidParam(req, 'id'), changes, req.sessionId ?? null, isOwner(req))
  )
})
