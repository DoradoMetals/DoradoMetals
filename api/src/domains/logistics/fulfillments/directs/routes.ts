import express from 'express'
import { requireParentAssigned } from '#crm/assignments/guard.ts'

import { scheduleDirect } from '#logistics/fulfillments/directs/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const fulfillmentAssigned = requireParentAssigned('fulfillment', 'fulfillment_id', 'query-and-body')
const router = express.Router()

router.post('/schedule_direct', requireEmployee, fulfillmentAssigned, scheduleDirect)

export default router
