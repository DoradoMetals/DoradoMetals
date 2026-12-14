import express from 'express'
import { requireAssigned } from '#crm/assignments/guard.ts'

import { getOrderSpotLocks, getOrderSpots, putOrderSpots } from '#orders/spots/controller.ts'

import { requireUser, requireEmployee } from '#shared/middleware/authMiddleware.ts'
import { requireOwnOrderParam } from '#shared/middleware/ownership.ts'

// Ruling 155: an employee reaches a subject, and what hangs off it, only
// when it is assigned to them.
const assignedOrder = requireAssigned('order')

const router = express.Router()

router.get('/:id/spots', requireUser, requireOwnOrderParam, assignedOrder, getOrderSpots)

router.get('/:id/spot_locks', requireEmployee, assignedOrder, getOrderSpotLocks)

router.put('/:id/spots', requireEmployee, assignedOrder, putOrderSpots)

export default router
