import express from 'express'
import { requireAssigned } from '#crm/assignments/guard.ts'

import { changeOrderAddress, getOrderAddress } from '#orders/addresses/controller.ts'
import { requireEmployee, requireUser } from '#shared/middleware/authMiddleware.ts'
import { requireOwnOrderParam } from '#shared/middleware/ownership.ts'

// Ruling 155: an employee reaches a subject, and what hangs off it, only
// when it is assigned to them.
const assignedOrder = requireAssigned('order')

const router = express.Router()

router.get('/:id/address', requireUser, requireOwnOrderParam, assignedOrder, getOrderAddress)
router.post('/:id/address', requireEmployee, assignedOrder, changeOrderAddress)

export default router
