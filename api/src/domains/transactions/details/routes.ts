import express from 'express'
import { requireParentAssigned } from '#crm/assignments/guard.ts'

import {
  getPaymentDetails,
  getPaymentDetailsBank,
  patchPaymentDetails,
} from '#transactions/details/controller.ts'
import { requireEmployee, requireOwner } from '#shared/middleware/authMiddleware.ts'

const detailAssigned = requireParentAssigned('detail')
const router = express.Router()

router.get('/:id', requireEmployee, detailAssigned, getPaymentDetails)

router.patch('/:id', requireEmployee, detailAssigned, patchPaymentDetails)

router.get('/:id/bank', requireOwner, detailAssigned, getPaymentDetailsBank)

export default router
