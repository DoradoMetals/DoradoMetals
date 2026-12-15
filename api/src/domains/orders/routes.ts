import express from 'express'
import { requireAssigned } from '#crm/assignments/guard.ts'

import {
  addFundsToOrder,
  adminCreateOrder,
  adoptAssay,
  cancelOrder,
  createOrder,
  finalizeOrder,
  getAdoptAssayProposal,
  getOrder,
  getOrderActivity,
  getOrderDocuments,
  getOrderSummary,
  listOrderSorts,
  listOrders,
  patchOrder,
  putPayoutMethods,
} from '#orders/controller.ts'

import lotRoutes from '#orders/lots/routes.ts'
import spotRoutes from '#orders/spots/routes.ts'
import addressRoutes from '#orders/addresses/routes.ts'
import disputeRoutes from '#orders/disputes/routes.ts'
import {
  createForOrder as createOrderNote,
  getForOrder as getOrderNotes,
} from '#crm/notes/controller.ts'

import { sellToRefiner, supplyOrder } from '#refining/controller.ts'
import {
  downloadOrderDocument,
  downloadOrderImport,
  importOrderDocument,
  sendOrderDocument,
  sendOrderImport,
  shareOrderImport,
} from '#documents/pdfs/controller.ts'
import { getFulfillmentByOrder } from '#logistics/fulfillments/controller.ts'
import { getPickupsByOrder } from '#logistics/fulfillments/pickups/controller.ts'
import { getDirectsByOrder } from '#logistics/fulfillments/directs/controller.ts'
import { getDropoffsByOrder } from '#logistics/fulfillments/dropoffs/controller.ts'
import { getShipmentsByOrder } from '#logistics/shipping/shipments/controller.ts'
import { getOrderClaims } from '#logistics/shipping/claims/controller.ts'
import { getOrderPaymentDetails } from '#transactions/details/controller.ts'
import {
  issueOrderRefund,
  listOrderRefunds,
  refundOrder,
} from '#transactions/refunds/controller.ts'

import { requireUser, requireEmployee } from '#shared/middleware/authMiddleware.ts'
import { requireOwnOrderParam } from '#shared/middleware/ownership.ts'

// Ruling 155: an employee reaches a subject, and what hangs off it, only
// when it is assigned to them.
const assignedOrder = requireAssigned('order')
const assignedOrderParam = requireAssigned('order', 'orderId')

const adminCustomerAssigned = requireAssigned('customer', 'user_id', 'query-and-body')
const router = express.Router()

router.get('/', requireUser, listOrders)
router.get('/sorts', requireEmployee, listOrderSorts)
// The business at a glance: an owner's counts every order, unassigned ones
// included; an employee's counts only the orders assigned to them, as the
// list does (ruling 155).
router.get('/summary', requireEmployee, getOrderSummary)
router.post('/', requireUser, createOrder)
router.post('/admin', requireEmployee, adminCustomerAssigned, adminCreateOrder)

router.use('/', lotRoutes)
router.use('/', spotRoutes)
router.use('/', addressRoutes)
router.use('/', disputeRoutes)

router.get('/:id', requireUser, requireOwnOrderParam, assignedOrder, getOrder)
router.get('/:id/activity', requireEmployee, assignedOrder, getOrderActivity)
router.get('/:id/notes', requireEmployee, assignedOrder, getOrderNotes)
router.post('/:id/notes', requireEmployee, assignedOrder, createOrderNote)
router.put('/:id/payout_methods', requireEmployee, assignedOrder, putPayoutMethods)
router.get('/:id/documents', requireUser, requireOwnOrderParam, assignedOrder, getOrderDocuments)
router.get(
  '/:id/documents/:kind',
  requireUser,
  requireOwnOrderParam,
  assignedOrder,
  downloadOrderDocument
)
router.post('/:id/documents/:kind/send', requireEmployee, assignedOrder, sendOrderDocument)
router.post(
  '/:id/documents/:kind',
  requireEmployee,
  assignedOrder,
  express.raw({ type: 'multipart/form-data', limit: '25mb' }),
  importOrderDocument
)
router.get(
  '/:id/imports/:pdf_id',
  requireUser,
  requireOwnOrderParam,
  assignedOrder,
  downloadOrderImport
)
router.patch('/:id/imports/:pdf_id', requireEmployee, assignedOrder, shareOrderImport)
router.post('/:id/imports/:pdf_id/send', requireEmployee, assignedOrder, sendOrderImport)

router.get(
  '/:orderId/fulfillments',
  requireUser,
  requireOwnOrderParam,
  assignedOrderParam,
  getFulfillmentByOrder
)
router.get(
  '/:orderId/shipments',
  requireUser,
  requireOwnOrderParam,
  assignedOrderParam,
  getShipmentsByOrder
)
router.get('/:id/claims', requireEmployee, assignedOrder, getOrderClaims)
router.get('/:orderId/pickups', requireEmployee, assignedOrderParam, getPickupsByOrder)
router.get('/:orderId/directs', requireEmployee, assignedOrderParam, getDirectsByOrder)
router.get('/:orderId/dropoffs', requireEmployee, assignedOrderParam, getDropoffsByOrder)
router.get(
  '/:orderId/payment-details',
  requireUser,
  requireOwnOrderParam,
  assignedOrderParam,
  getOrderPaymentDetails
)

router.post('/:id/add_funds', requireEmployee, assignedOrder, addFundsToOrder)
router.post('/:id/finalize', requireEmployee, assignedOrder, finalizeOrder)
router.post('/:id/cancel', requireEmployee, assignedOrder, cancelOrder)
router.get('/:id/refunds', requireEmployee, assignedOrder, listOrderRefunds)
router.post('/:id/refunds', requireEmployee, assignedOrder, refundOrder)
router.post('/:id/refunds/:refund_id/issue', requireEmployee, assignedOrder, issueOrderRefund)
router.post('/:id/supply', requireEmployee, assignedOrder, supplyOrder)
router.post('/:id/refining-sale', requireEmployee, assignedOrder, sellToRefiner)
router.get('/:id/adopt_assay', requireEmployee, assignedOrder, getAdoptAssayProposal)
router.post('/:id/adopt_assay', requireEmployee, assignedOrder, adoptAssay)

router.patch('/:id', requireEmployee, assignedOrder, patchOrder)

export default router
