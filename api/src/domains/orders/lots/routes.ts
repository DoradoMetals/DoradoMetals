import express from 'express'
import { requireAssigned, requireOwnUpload, requireParentAssigned } from '#crm/assignments/guard.ts'

import {
  createOrderLot,
  getOrderLots,
  patchOrderLot,
  unlinkOrderLot,
} from '#orders/lots/controller.ts'
import { splitOrderLot } from '#inventory/controller.ts'

import { requireUser, requireEmployee } from '#shared/middleware/authMiddleware.ts'
import { requireOwnOrderParam } from '#shared/middleware/ownership.ts'

// Ruling 155: an employee reaches a subject, and what hangs off it, only
// when it is assigned to them.
const assignedOrder = requireAssigned('order')

const lotAssigned = requireParentAssigned('lot')
// A cover image an employee names is an image they uploaded.
const ownUpload = requireOwnUpload()
const router = express.Router()

router.patch('/lots/:id', requireEmployee, lotAssigned, ownUpload, patchOrderLot)
router.post('/lots/:id/unlink', requireEmployee, lotAssigned, unlinkOrderLot)
router.post('/lots/:id/split', requireEmployee, lotAssigned, splitOrderLot)

router.get('/:id/lots', requireUser, requireOwnOrderParam, assignedOrder, getOrderLots)
router.post('/:id/lots', requireEmployee, assignedOrder, createOrderLot)

export default router
