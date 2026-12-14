import express from 'express'
import { requireParentAssigned } from '#crm/assignments/guard.ts'

import {
  cancelLabel,
  cancelPickup,
  checkPickup,
  getLocations,
  getTracking,
  validateAddress,
} from '#logistics/shipping/operations/controller.ts'

import { requireUser, requireEmployee } from '#shared/middleware/authMiddleware.ts'
import { requireOwnShipment } from '#shared/middleware/ownership.ts'

const labelAssigned = requireParentAssigned('shipment', 'shipment_id', 'query-and-body')
const pickupAssigned = requireParentAssigned('pickup', 'pickup_id', 'query-and-body')
const router = express.Router()

router.post('/validate_address', requireUser, validateAddress)
router.post('/get_locations', requireUser, getLocations)
router.post('/check_pickup', requireUser, checkPickup)
router.post('/get_tracking', requireUser, requireOwnShipment, labelAssigned, getTracking)

router.post('/cancel_label', requireEmployee, labelAssigned, cancelLabel)
router.post('/cancel_pickup', requireEmployee, pickupAssigned, cancelPickup)

export default router
