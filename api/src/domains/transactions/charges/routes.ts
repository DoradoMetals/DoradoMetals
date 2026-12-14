import express from 'express'
import { requireParentAssigned, requireAssigned } from '#crm/assignments/guard.ts'
import {
  getCharge,
  openCharge,
  patchCharge,
  requestCharge,
} from '#transactions/charges/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const chargeAssigned = requireParentAssigned('charge')
const bodyOrder = requireAssigned('order', 'order_id', 'query-and-body')
const bodyRefiningOrder = requireAssigned('refining_order', 'refining_order_id', 'query-and-body')
const bodyBankLink = requireParentAssigned('bank_link', 'bank_link_id', 'query-and-body')
const router = express.Router()

router.post('/', requireEmployee, bodyOrder, bodyRefiningOrder, openCharge)
router.get('/:id', requireEmployee, chargeAssigned, getCharge)
router.post('/:id/request', requireEmployee, chargeAssigned, bodyBankLink, requestCharge)
router.patch('/:id', requireEmployee, chargeAssigned, patchCharge)

export default router
