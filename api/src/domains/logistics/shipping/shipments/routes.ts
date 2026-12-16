import express from 'express'
import { requireParentAssigned } from '#crm/assignments/guard.ts'

import {
  buyShipmentLabel,
  chargeShipment,
  getShipment,
  patchShipment,
  recordShipmentActualCost,
  recordShipmentTracking,
  releaseShipmentLabelClaim,
  trackCancelledLabel,
} from '#logistics/shipping/shipments/controller.ts'
import claimRoutes from '#logistics/shipping/claims/routes.ts'
import { requireEmployee, requireUser } from '#shared/middleware/authMiddleware.ts'
import { requireOwnShipment } from '#shared/middleware/ownership.ts'

const shipmentAssigned = requireParentAssigned('shipment')
const router = express.Router()

router.use('/', claimRoutes)

router.get('/:id', requireUser, requireOwnShipment, shipmentAssigned, getShipment)

router.patch('/:id', requireEmployee, shipmentAssigned, patchShipment)

router.post('/:id/label', requireEmployee, shipmentAssigned, buyShipmentLabel)
router.post('/:id/label/release', requireEmployee, shipmentAssigned, releaseShipmentLabelClaim)
router.post('/:id/charge', requireEmployee, shipmentAssigned, chargeShipment)
router.post('/:id/actual_cost', requireEmployee, shipmentAssigned, recordShipmentActualCost)
router.post('/:id/tracking', requireEmployee, shipmentAssigned, recordShipmentTracking)
router.post(
  '/:id/cancelled_labels/:label_id/tracking',
  requireEmployee,
  shipmentAssigned,
  trackCancelledLabel
)

export default router
