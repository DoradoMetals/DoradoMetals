import express from 'express'
import { requireParentAssigned } from '#crm/assignments/guard.ts'

import { getShipmentClaims, openClaim, patchClaim } from '#logistics/shipping/claims/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const shipmentAssigned = requireParentAssigned('shipment')
const claimAssigned = requireParentAssigned('claim', 'claim_id')
const router = express.Router()

router.get('/:id/claims', requireEmployee, shipmentAssigned, getShipmentClaims)
router.post('/:id/claims', requireEmployee, shipmentAssigned, openClaim)
router.patch('/:id/claims/:claim_id', requireEmployee, shipmentAssigned, claimAssigned, patchClaim)

export default router
