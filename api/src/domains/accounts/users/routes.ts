import express from 'express'
import { requireAssigned } from '#crm/assignments/guard.ts'

import { list, listAdmins, getOne, names, patchUser } from '#accounts/users/controller.ts'
import { updateCredit } from '#transactions/credit/controller.ts'
import { requireEmployee, requireOwner, requireUser } from '#shared/middleware/authMiddleware.ts'

// Ruling 155: an employee reaches a subject, and what hangs off it, only
// when it is assigned to them.
const assignedCustomer = requireAssigned('customer')

const router = express.Router()

router.get('/admins', requireOwner, listAdmins)
router.get('/names', requireUser, names)
router.get('/', requireEmployee, list)
router.get('/:id', requireEmployee, assignedCustomer, getOne)
router.patch('/:id', requireOwner, patchUser)
router.post('/:id/credit', requireOwner, updateCredit)

export default router
