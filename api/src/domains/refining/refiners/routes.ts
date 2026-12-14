import express from 'express'

import { getAllRefiners } from '#refining/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const router = express.Router()

router.get('/get_all', requireEmployee, getAllRefiners)

export default router
