import { asyncHandler } from '#shared/middleware/asyncHandler.ts'
import { strictBody, uuidParam } from '#shared/http/validate.ts'
import { EmployeePatch } from '@dorado/contracts'
import * as employeeService from '#accounts/employees/service.ts'

export const listEmployees = asyncHandler(async (_req, res) => {
  return res.json(await employeeService.list())
})

export const patchEmployee = asyncHandler(async (req, res) => {
  const body = strictBody(EmployeePatch, req.body)
  return res.json(await employeeService.patch(uuidParam(req, 'id'), body))
})
