import express from 'express'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import * as controller from '#crm/lookups/controller.ts'

const router = express.Router()

router.get('/sources', requireEmployee, controller.sources)
router.get('/estimate-kinds', requireEmployee, controller.estimateKinds)
router.get('/contact-preferences', requireEmployee, controller.contactPreferences)
router.get('/weight-units', requireEmployee, controller.weightUnits)
router.get('/purities', requireEmployee, controller.purities)
router.get('/document-kinds', requireEmployee, controller.documentKinds)

export default router
