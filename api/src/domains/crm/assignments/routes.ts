import express from 'express'
import {
  assign,
  createRule,
  listRuleMembers,
  listRules,
  patchRule,
  putRuleMember,
  removeRuleMember,
} from '#crm/assignments/controller.ts'
import { requireOwner } from '#shared/middleware/authMiddleware.ts'

// Rulings 155 and 156: assigning by hand and configuring the auto-assign
// rules are the owner's.
const router = express.Router()

router.post('/assignments', requireOwner, assign)
router.get('/assignment-rules', requireOwner, listRules)
router.post('/assignment-rules', requireOwner, createRule)
router.patch('/assignment-rules/:id', requireOwner, patchRule)
router.get('/assignment-rules/:id/members', requireOwner, listRuleMembers)
router.post('/assignment-rules/:id/members', requireOwner, putRuleMember)
router.delete('/assignment-rules/:id/members/:user_id', requireOwner, removeRuleMember)

export default router
