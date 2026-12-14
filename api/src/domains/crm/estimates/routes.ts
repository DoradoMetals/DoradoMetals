import express from 'express'
import { requireAssigned, requireOwnUpload } from '#crm/assignments/guard.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import * as controller from '#crm/estimates/controller.ts'

// Ruling 155: an employee reaches a subject, and what hangs off it, only
// when it is assigned to them.
const assignedLead = requireAssigned('lead')
const ownUpload = requireOwnUpload()

const router = express.Router()

router.get('/:id/estimate/items', requireEmployee, assignedLead, controller.getAll)
router.post('/:id/estimate/items', requireEmployee, assignedLead, controller.create)
router.patch('/:id/estimate/items/:itemId', requireEmployee, assignedLead, controller.update)
router.delete('/:id/estimate/items/:itemId', requireEmployee, assignedLead, controller.remove)
router.get(
  '/:id/estimate/items/:itemId/images',
  requireEmployee,
  assignedLead,
  controller.getImages
)
router.post(
  '/:id/estimate/items/:itemId/images',
  requireEmployee,
  assignedLead,
  ownUpload,
  controller.addImage
)
router.delete(
  '/:id/estimate/items/:itemId/images/:imageId',
  requireEmployee,
  assignedLead,
  controller.removeImage
)

export default router
