import express from 'express'
import { requireAssigned, requireParentAssigned } from '#crm/assignments/guard.ts'
import {
  retrievePaymentIntent,
  updatePaymentIntent,
  cancelPaymentIntent,
} from '#transactions/controller.ts'

import { requireUser, requireEmployee } from '#shared/middleware/authMiddleware.ts'

const namedCustomer = requireAssigned('customer', 'user_id', 'query-and-body')
const intentAssigned = requireParentAssigned(
  'payment_intent',
  'payment_intent_id',
  'query-and-body'
)
const router = express.Router()

router.get('/retrieve_payment_intent', requireUser, namedCustomer, retrievePaymentIntent)
router.post('/update_payment_intent', requireUser, namedCustomer, updatePaymentIntent)
router.post('/cancel_payment_intent', requireEmployee, intentAssigned, cancelPaymentIntent)

export default router
