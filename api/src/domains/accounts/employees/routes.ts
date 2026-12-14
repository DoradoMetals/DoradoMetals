import express from 'express'

import { listEmployees, patchEmployee } from '#accounts/employees/controller.ts'
import { requireEmployee, requireOwner } from '#shared/middleware/authMiddleware.ts'

// Ruling 155: employee management is the owner's. The list stays staff: the
// Driver and Assigned-to selects need the names.
const router = express.Router()

router.get('/', requireEmployee, listEmployees)
router.patch('/:id', requireOwner, patchEmployee)

export default router
