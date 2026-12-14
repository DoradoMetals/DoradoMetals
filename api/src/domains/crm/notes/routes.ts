import express from 'express'
import { requireAssigned, requireParentAssigned } from '#crm/assignments/guard.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import * as controller from '#crm/notes/controller.ts'

const router = express.Router()

// A note follows its subject (ruling 155): the lead, customer, order or
// refiner order it is listed for or written on must be assigned to an employee.
const subjectAssigned = [
  requireAssigned('lead', 'lead_id', 'query-and-body'),
  requireAssigned('customer', 'user_id', 'query-and-body'),
  requireAssigned('order', 'order_id', 'query-and-body'),
  requireAssigned('refining_order', 'refining_order_id', 'query-and-body'),
]

router.get('/', requireEmployee, ...subjectAssigned, controller.getAll)
router.post('/', requireEmployee, ...subjectAssigned, controller.create)
const noteAssigned = requireParentAssigned('note')

router.patch('/:id', requireEmployee, noteAssigned, controller.update)
router.delete('/:id', requireEmployee, noteAssigned, controller.remove)

export default router
