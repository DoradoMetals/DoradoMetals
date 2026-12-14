import express from 'express'
import { requireParentAssigned, requireAssigned } from '#crm/assignments/guard.ts'
import {
  getPayout,
  listPayTo,
  openPayout,
  patchPayout,
  sendPayout,
} from '#transactions/payouts/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const payoutAssigned = requireParentAssigned('payout')
const bodyOrder = requireAssigned('order', 'order_id', 'query-and-body')
const bodyRefiningOrder = requireAssigned('refining_order', 'refining_order_id', 'query-and-body')
const bodyDetail = requireParentAssigned('detail', 'details_id', 'query-and-body')
const bodyBankLink = requireParentAssigned('bank_link', 'bank_link_id', 'query-and-body')
const namedCustomer = requireAssigned('customer', 'user_id', 'query-and-body')
const router = express.Router()

router.post(
  '/',
  requireEmployee,
  bodyOrder,
  bodyRefiningOrder,
  bodyDetail,
  bodyBankLink,
  openPayout
)
router.get('/pay_to', requireEmployee, namedCustomer, listPayTo)
router.get('/:id', requireEmployee, payoutAssigned, getPayout)
router.post('/:id/send', requireEmployee, payoutAssigned, sendPayout)
router.patch('/:id', requireEmployee, payoutAssigned, patchPayout)

export default router
