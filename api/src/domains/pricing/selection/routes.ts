import express from 'express'
import { orderPreview, selectionSummary } from '#pricing/controller.ts'
import { requireAssigned, requireParentAssigned } from '#crm/assignments/guard.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

// Ruling 155: a preview names the customer the order is for, or the lots a
// refiner sale would take; an employee previews only for what they hold.
const bodyCustomer = requireAssigned('customer', 'user_id', 'query-and-body')
const bodyLots = requireParentAssigned('inventory_lot', 'lot_ids', 'query-and-body')
// The selection total names the orders it sums in the query.
const queryOrders = requireAssigned('order', 'order_ids', 'query-and-body')

const router = express.Router()

router.get('/selection', requireEmployee, queryOrders, selectionSummary)
router.post('/preview', requireEmployee, bodyCustomer, bodyLots, orderPreview)

export default router
