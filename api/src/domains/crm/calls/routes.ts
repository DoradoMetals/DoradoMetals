import express from 'express'
import { requireParentAssigned } from '#crm/assignments/guard.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import * as controller from '#crm/calls/controller.ts'

// Ruling 155: a call follows the customer or lead it is with.
const callAssigned = requireParentAssigned('call')

const router = express.Router()
router.post('/token', requireEmployee, controller.token)
router.post('/presence', requireEmployee, controller.presence)
router.get('/:id', requireEmployee, callAssigned, controller.getOne)

export default router
