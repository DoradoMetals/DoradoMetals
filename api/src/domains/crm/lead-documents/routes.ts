import express from 'express'
import { requireAssigned } from '#crm/assignments/guard.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import * as controller from '#crm/lead-documents/controller.ts'

// Ruling 155: an employee reaches a subject, and what hangs off it, only
// when it is assigned to them.
const assignedLead = requireAssigned('lead')

const router = express.Router()

router.get('/:id/documents', requireEmployee, assignedLead, controller.getAll)
router.post(
  '/:id/documents',
  requireEmployee,
  assignedLead,
  express.raw({ type: 'multipart/form-data', limit: '25mb' }),
  controller.add
)
router.delete('/:id/documents/:pdfId', requireEmployee, assignedLead, controller.remove)
router.get('/:id/documents/:pdfId/url', requireEmployee, assignedLead, controller.url)
router.post('/:id/documents/:pdfId/send', requireEmployee, assignedLead, controller.send)

export default router
