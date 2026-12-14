import { UpdateCreditBody } from '@dorado/contracts'
import { parseStrict, uuidParam } from '#shared/http/validate.ts'
import { asyncHandler } from '#shared/middleware/asyncHandler.ts'
import * as creditService from '#transactions/credit/service.ts'

export const updateCredit = asyncHandler(async (req, res) => {
  const body = parseStrict(UpdateCreditBody, req.body, 'users/credit body')
  return res.status(200).json(await creditService.adjustDoradoCredit(uuidParam(req, 'id'), body))
})
