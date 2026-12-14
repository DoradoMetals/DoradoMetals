import express from 'express'

import { listLocations } from '#accounts/places/locations/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const router = express.Router()

router.get('/', requireEmployee, listLocations)

export default router
