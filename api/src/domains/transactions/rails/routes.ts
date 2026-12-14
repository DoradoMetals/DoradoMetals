import express from 'express'
import { getPaymentView } from '#transactions/rails/controller.ts'
import { requireAssigned } from '#crm/assignments/guard.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

// Ruling 155: an order's payments follow the order.
const assignedOrder = requireAssigned('order', 'orderId')

const router = express.Router()

router.get('/:orderId', requireEmployee, assignedOrder, getPaymentView)

export default router
