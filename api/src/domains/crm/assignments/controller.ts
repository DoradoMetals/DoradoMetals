import { asyncHandler } from '#shared/middleware/asyncHandler.ts'
import { strictBody, uuidParam } from '#shared/http/validate.ts'
import {
  AssignBody,
  AssignmentRuleMemberPatch,
  AssignmentRuleNew,
  AssignmentRulePatch,
} from '@dorado/contracts'
import * as service from '#crm/assignments/service.ts'

export const assign = asyncHandler(async (req, res) =>
  res.status(201).json(await service.assign(strictBody(AssignBody, req.body)))
)

export const listRules = asyncHandler(async (_req, res) =>
  res.status(200).json(await service.listRules())
)

export const createRule = asyncHandler(async (req, res) =>
  res.status(201).json(await service.createRule(strictBody(AssignmentRuleNew, req.body)))
)

export const patchRule = asyncHandler(async (req, res) =>
  res
    .status(200)
    .json(await service.patchRule(uuidParam(req, 'id'), strictBody(AssignmentRulePatch, req.body)))
)

export const listRuleMembers = asyncHandler(async (req, res) =>
  res.status(200).json(await service.ruleMembers(uuidParam(req, 'id')))
)

export const putRuleMember = asyncHandler(async (req, res) =>
  res
    .status(200)
    .json(
      await service.putRuleMember(
        uuidParam(req, 'id'),
        strictBody(AssignmentRuleMemberPatch, req.body)
      )
    )
)

export const removeRuleMember = asyncHandler(async (req, res) => {
  await service.removeRuleMember(uuidParam(req, 'id'), uuidParam(req, 'user_id'))
  return res.status(204).end()
})
