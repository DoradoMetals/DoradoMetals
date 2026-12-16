import express from 'express'

import { listLocations } from '#accounts/places/locations/controller.ts'
import { requireUser } from '#shared/middleware/authMiddleware.ts'

const router = express.Router()

router.get('/', requireUser, listLocations)

export default router
