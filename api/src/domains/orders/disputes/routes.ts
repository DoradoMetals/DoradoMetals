import express from 'express'
import { requireAssigned, requireParentAssigned } from '#crm/assignments/guard.ts'

import { getOrderDisputes, openLotDispute, resolveDispute } from '#orders/disputes/controller.ts'

import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

// Ruling 155: an employee reaches a subject, and what hangs off it, only
// when it is assigned to them.
const assignedOrder = requireAssigned('order')

const lotAssigned = requireParentAssigned('lot')
const disputeAssigned = requireParentAssigned('dispute')
const router = express.Router()

router.get('/:id/disputes', requireEmployee, assignedOrder, getOrderDisputes)
router.post('/lots/:id/disputes', requireEmployee, lotAssigned, openLotDispute)
router.patch('/disputes/:id', requireEmployee, disputeAssigned, resolveDispute)

export default router
