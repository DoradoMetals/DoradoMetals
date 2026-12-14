import express from 'express'
import { requireAssigned, requireParentAssigned } from '#crm/assignments/guard.ts'

import {
  cancelSchedule,
  createFulfillment,
  getFulfillment,
  getSchedule,
  patchFulfillment,
  setMethod,
  setStatus,
} from '#logistics/fulfillments/controller.ts'
import { getFulfillmentRates } from '#logistics/shipping/operations/controller.ts'

import methodRoutes from '#logistics/fulfillments/methods/routes.ts'
import pickupRoutes from '#logistics/fulfillments/pickups/routes.ts'
import directRoutes from '#logistics/fulfillments/directs/routes.ts'

import { requireEmployee, requireUser } from '#shared/middleware/authMiddleware.ts'

const fulfillmentAssigned = requireParentAssigned('fulfillment', 'fulfillment_id', 'query-and-body')
// A fulfillment is created for the order or refiner order the body names; an
// employee makes one only for a subject assigned to them (ruling 155).
const bodyOrder = requireAssigned('order', 'order_id', 'query-and-body')
const bodyRefiningOrder = requireAssigned('refining_order', 'refining_order_id', 'query-and-body')
// A fulfillment for a checkout is judged by the checkout's customer, as the
// routes under /api/checkout are.
const bodyCheckout = requireParentAssigned('checkout', 'checkout_id', 'query-and-body')
const router = express.Router()

router.use('/methods', methodRoutes)
router.use('/', pickupRoutes)
router.use('/', directRoutes)

router.get('/schedule', requireEmployee, getSchedule)

router.post('/cancel_schedule', requireEmployee, fulfillmentAssigned, cancelSchedule)
router.post('/set_method', requireEmployee, fulfillmentAssigned, setMethod)
router.post('/set_status', requireEmployee, fulfillmentAssigned, setStatus)

router.post('/', requireUser, bodyOrder, bodyRefiningOrder, bodyCheckout, createFulfillment)
router.get('/:id', requireUser, getFulfillment)
router.get('/:id/rates', requireUser, getFulfillmentRates)
router.patch('/:id', requireUser, patchFulfillment)

export default router
