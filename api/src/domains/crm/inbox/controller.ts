import { requiredParam, viewerScope } from '#shared/http/caller.ts'
import { uuidValue } from '#shared/http/validate.ts'
import { asyncHandler } from '#shared/middleware/asyncHandler.ts'
import { parseKey } from '#crm/inbox/rules.ts'
import * as service from '#crm/inbox/service.ts'

export const list = asyncHandler(async (req, res) => {
  return res.status(200).json(await service.list(viewerScope(req)))
})

export const markRead = asyncHandler(async (req, res) => {
  const key = requiredParam(req.params.key, 'key')
  // The id of a customer's conversation is read as any other id is: a uuid, in
  // either case, or a 400.
  const { user_id } = parseKey(key)
  await service.markRead(user_id === null ? key : `user:${uuidValue(user_id, 'key')}`)
  return res.status(200).json({ message: 'marked read' })
})
