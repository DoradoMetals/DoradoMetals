import express from 'express'
import { requireAssigned } from '#crm/assignments/guard.ts'

import {
  getCheckout,
  patchCheckout,
  saveCheckoutPayout,
  getCheckoutLots,
  putCheckoutLots,
  deleteCheckoutLots,
} from '#checkout/controller.ts'
import { requireUser } from '#shared/middleware/authMiddleware.ts'

const customerNamed = requireAssigned('customer', 'user_id', 'query-and-body')
const router = express.Router()

router.get('/', requireUser, customerNamed, getCheckout)
router.get('/lots', requireUser, customerNamed, getCheckoutLots)
router.put('/lots', requireUser, customerNamed, putCheckoutLots)
router.delete('/lots', requireUser, customerNamed, deleteCheckoutLots)
router.patch('/', requireUser, customerNamed, patchCheckout)
router.post('/payout', requireUser, customerNamed, saveCheckoutPayout)

export default router
