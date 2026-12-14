import express from 'express'
import { requireParentAssigned } from '#crm/assignments/guard.ts'

import { schedulePickup } from '#logistics/fulfillments/pickups/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const fulfillmentAssigned = requireParentAssigned('fulfillment', 'fulfillment_id', 'query-and-body')
const router = express.Router()

router.post('/schedule_pickup', requireEmployee, fulfillmentAssigned, schedulePickup)

export default router
