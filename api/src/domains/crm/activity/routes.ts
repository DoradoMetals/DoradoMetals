import express from 'express'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import * as controller from '#crm/activity/controller.ts'

const router = express.Router()

router.get('/', requireEmployee, controller.list)

export default router
