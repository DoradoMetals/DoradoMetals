import express from 'express'

import { sendPickupCompleteEmail, sendPricedEmail } from '#documents/emails/controller.ts'

import { requireEmployee, requireUser } from '#shared/middleware/authMiddleware.ts'

const router = express.Router()

router.post('/purchase_order_priced', requireUser, sendPricedEmail)
router.post('/pickup_complete', requireEmployee, sendPickupCompleteEmail)

export default router
