import express from 'express'
import { requireOwnUpload, requireParentAssigned } from '#crm/assignments/guard.ts'

import {
  addLotImage,
  combineLots,
  getInventorySummary,
  getLot,
  getLotImages,
  listLots,
  removeLotImage,
} from '#inventory/controller.ts'

import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const lotAssigned = requireParentAssigned('inventory_lot')
const ownUpload = requireOwnUpload()
const combinedAssigned = requireParentAssigned('inventory_lot', 'lot_ids', 'query-and-body')
const router = express.Router()

router.get('/', requireEmployee, listLots)
router.post('/combine', requireEmployee, combinedAssigned, combineLots)
router.get('/:id', requireEmployee, lotAssigned, getLot)
router.get('/:id/images', requireEmployee, lotAssigned, getLotImages)
router.post('/:id/images', requireEmployee, lotAssigned, ownUpload, addLotImage)
router.delete('/:id/images/:imageId', requireEmployee, lotAssigned, removeLotImage)

export const inventorySummaryRoutes = express.Router()
inventorySummaryRoutes.get('/summary', requireEmployee, getInventorySummary)

export default router
