import express from 'express'
import { listMetals, listPurityLabels } from '#pricing/metals/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const router = express.Router()

router.get('/purity_labels', requireEmployee, listPurityLabels)
router.get('/', requireEmployee, listMetals)

export default router
