import express from 'express'
import { requireAssigned } from '#crm/assignments/guard.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import * as controller from '#crm/timeline/controller.ts'

// Ruling 155: an employee reaches a subject, and what hangs off it, only
// when it is assigned to them.
const assignedCustomer = requireAssigned('customer')

const router = express.Router()
router.get('/:id/timeline', requireEmployee, assignedCustomer, controller.getTimeline)

export default router
