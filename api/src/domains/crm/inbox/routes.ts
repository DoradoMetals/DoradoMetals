import express from 'express'
import { requireConversationAssigned } from '#crm/assignments/guard.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import * as controller from '#crm/inbox/controller.ts'

const conversationAssigned = requireConversationAssigned()

const router = express.Router()
router.get('/', requireEmployee, controller.list)
// Ruling 155: a conversation is the lead's or the customer's it is with.
router.patch('/:key/read', requireEmployee, conversationAssigned, controller.markRead)

export default router
