import express from 'express'
import { requireAssigned } from '#crm/assignments/guard.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import * as controller from '#crm/timeline/controller.ts'

// Ruling 155: an employee reaches a subject, and what hangs off it, only
// when it is assigned to them.
const assignedLead = requireAssigned('lead')

const router = express.Router()
router.get('/:id/timeline', requireEmployee, assignedLead, controller.getLeadTimeline)

export default router
