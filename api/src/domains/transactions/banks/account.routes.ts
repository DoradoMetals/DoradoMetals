import express from 'express'
import {
  listCustomerBankLinks,
  resendBankLink,
  sendBankLink,
} from '#transactions/banks/controller.ts'
import { requireAssigned } from '#crm/assignments/guard.ts'
import { requireEmployee, requireUser } from '#shared/middleware/authMiddleware.ts'

// Ruling 160: a customer's linked accounts and the Hosted Link staff send.
// Ruling 155: an employee reaches them only for a customer assigned to them.
const assignedCustomer = requireAssigned('customer')
const router = express.Router()

router.get('/:id/bank-links', requireUser, assignedCustomer, listCustomerBankLinks)
router.post('/:id/bank-links', requireEmployee, assignedCustomer, sendBankLink)
router.post('/:id/bank-links/:linkId/resend', requireEmployee, assignedCustomer, resendBankLink)

export default router
