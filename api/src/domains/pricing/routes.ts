import express from 'express'
import {
  catalogQuote,
  checkoutQuote,
  orderQuote,
  profitBreakdown,
  refiningOrderQuote,
} from '#pricing/controller.ts'
import { requireAssigned } from '#crm/assignments/guard.ts'
import { requireUser, requireEmployee } from '#shared/middleware/authMiddleware.ts'
import { requireOwnOrder } from '#shared/middleware/ownership.ts'

// Ruling 155: the two staff money reads name their subject in the body, and an
// employee reads the figures of what is assigned to them alone.
const bodyRefiningOrder = requireAssigned('refining_order', 'refining_order_id', 'query-and-body')
const bodyOrder = requireAssigned('order', 'order_id', 'query-and-body')
// The checkout quote names its customer in `user_id`, and reading it makes the
// customer's checkout row, so it carries the guard of `/api/checkout/*`.
const customerNamed = requireAssigned('customer', 'user_id', 'query-and-body')

const router = express.Router()

router.post('/catalog', catalogQuote)
router.get('/checkout', requireUser, customerNamed, checkoutQuote)
router.post('/order', requireUser, requireOwnOrder, orderQuote)
router.post('/refining_order', requireEmployee, bodyRefiningOrder, refiningOrderQuote)
router.post('/profit_breakdown', requireEmployee, bodyOrder, profitBreakdown)

export default router
