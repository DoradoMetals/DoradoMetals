import express from 'express'
import { requireAssigned, requireImageHeld, requireParentAssigned } from '#crm/assignments/guard.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import * as controller from '#crm/sms/controller.ts'

// Ruling 155: a text follows the customer or lead it is with. A conversation
// is named by user_id or by number; a send or a consent request by user_id or
// lead_id; one message by its id.
const subjectAssigned = [
  requireAssigned('customer', 'user_id', 'query-and-body'),
  requireAssigned('lead', 'lead_id', 'query-and-body'),
  requireParentAssigned('phone', 'number', 'query-and-body'),
]
const messageAssigned = requireParentAssigned('sms')
// Each image a text sends is the sender's own upload, or hangs off a subject
// assigned to them.
const imagesHeld = requireImageHeld('image_ids', 'query-and-body')

const router = express.Router()
router.get('/', requireEmployee, ...subjectAssigned, controller.getConversation)
router.post('/', requireEmployee, ...subjectAssigned, imagesHeld, controller.send)
router.post('/consent_request', requireEmployee, ...subjectAssigned, controller.requestConsent)
router.get('/:id', requireEmployee, messageAssigned, controller.getOne)

export default router
