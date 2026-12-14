import express from 'express'

import { searchEverything } from '#orders/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const router = express.Router()

router.get('/', requireEmployee, searchEverything)

export default router
