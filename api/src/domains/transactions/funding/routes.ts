import express from 'express'
import { listFundingSources } from '#transactions/funding/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

// The accounts a payout is sent from (ruling 116): a lookup the Create Order
// drawer reads. No row is a subject, so it is not scoped.
const router = express.Router()

router.get('/', requireEmployee, listFundingSources)

export default router
