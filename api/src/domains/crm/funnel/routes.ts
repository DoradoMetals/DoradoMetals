import express from 'express'
import { requireEmployee, requireOwner } from '#shared/middleware/authMiddleware.ts'
import * as controller from '#crm/funnel/controller.ts'

const router = express.Router()

// The business-wide counts: open, unassigned, never contacted, the response and
// conversion rates. They count every lead, so they are the owner's alone; the
// summary below is the same read scoped to the viewer (decision D1).
router.get('/funnel', requireOwner, controller.get)
// The totals line and stat tiles: an owner's count every lead, unassigned ones
// included; an employee's count only the leads assigned to them, as the leads
// list does (ruling 155).
router.get('/summary', requireEmployee, controller.summary)
// The Assign picker: assigning is the owner's (ruling 155).
router.get('/assignees', requireOwner, controller.assignees)

export default router
