import express from 'express'
import { requireAssigned } from '#crm/assignments/guard.ts'
import { requireEmployee, requireOwner } from '#shared/middleware/authMiddleware.ts'
import {
  getOne,
  getAll,
  create,
  update,
  remove,
  restore,
  convert,
  exportCsv,
  assign,
} from '#crm/leads/controller.ts'

// Ruling 155: an employee reaches a subject, and what hangs off it, only
// when it is assigned to them.
const assignedLead = requireAssigned('lead')

const router = express.Router()

router.get('/', requireEmployee, getAll)
router.post('/', requireEmployee, create)
router.get('/export', requireEmployee, exportCsv)
// Assigning and reassigning is the owner's (ruling 155), in bulk as one by one.
router.post('/assign', requireOwner, assign)
router.get('/:id', requireEmployee, assignedLead, getOne)
router.patch('/:id', requireEmployee, assignedLead, update)
router.delete('/:id', requireEmployee, assignedLead, remove)
router.post('/:id/restore', requireEmployee, assignedLead, restore)
router.post('/:id/convert', requireEmployee, assignedLead, convert)

export default router
