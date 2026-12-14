import express from 'express'
import { requireAssigned, requireParentAssigned } from '#crm/assignments/guard.ts'

import {
  assignRefiningLots,
  batchRefiningOrders,
  cancelRefiningOrder,
  createPoolLock,
  createRefiningOrder,
  deleteRefiningLot,
  getPoolBalances,
  getPoolEntries,
  getRefiningDocuments,
  getRefiningLots,
  getRefiningOrder,
  getRefiningSettlementLines,
  getRefiningSpots,
  listRefiningOrders,
  markRefiningOrderReturned,
  patchRefiningLot,
  patchRefiningOrder,
  sendRefiningOrder,
  settleRefiningOrder,
} from '#refining/controller.ts'

import { getRefiningPayment } from '#transactions/rails/controller.ts'
import { getFulfillmentByRefiningOrder } from '#logistics/fulfillments/controller.ts'
import { downloadRefiningDocument, importRefiningDocument } from '#documents/pdfs/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import { parseRefiningSettlement } from '#refining/settlement-parse/controller.ts'

// Ruling 155: an employee reaches a subject, and what hangs off it, only
// when it is assigned to them.
const assignedRefiningOrder = requireAssigned('refining_order')

const refiningLotAssigned = requireParentAssigned('refining_lot')
const bodyRefiningOrder = requireAssigned('refining_order', 'refining_order_id', 'query-and-body')
const bodyLot = requireParentAssigned('inventory_lot', 'lot_id', 'query-and-body')
const bodyLots = requireParentAssigned('inventory_lot', 'lot_ids', 'query-and-body')
const bodyOrders = requireAssigned('order', 'order_ids', 'query-and-body')
const router = express.Router()

router.get('/pool', requireEmployee, getPoolBalances)
router.get('/pool/entries', requireEmployee, getPoolEntries)
router.post('/pool/locks', requireEmployee, bodyRefiningOrder, bodyLot, createPoolLock)

router.patch('/lots/:id', requireEmployee, refiningLotAssigned, patchRefiningLot)
router.delete('/lots/:id', requireEmployee, refiningLotAssigned, deleteRefiningLot)

router.get('/orders', requireEmployee, listRefiningOrders)
router.post('/orders', requireEmployee, bodyLots, createRefiningOrder)
router.post('/orders/batch', requireEmployee, bodyLots, bodyOrders, batchRefiningOrders)
router.get('/orders/:id', requireEmployee, assignedRefiningOrder, getRefiningOrder)
router.patch('/orders/:id', requireEmployee, assignedRefiningOrder, patchRefiningOrder)
router.post('/orders/:id/send', requireEmployee, assignedRefiningOrder, sendRefiningOrder)
router.post('/orders/:id/cancel', requireEmployee, assignedRefiningOrder, cancelRefiningOrder)
router.post(
  '/orders/:id/returned',
  requireEmployee,
  assignedRefiningOrder,
  markRefiningOrderReturned
)
router.get('/orders/:id/spots', requireEmployee, assignedRefiningOrder, getRefiningSpots)
router.get('/orders/:id/payment', requireEmployee, assignedRefiningOrder, getRefiningPayment)
router.get(
  '/orders/:id/fulfillment',
  requireEmployee,
  assignedRefiningOrder,
  getFulfillmentByRefiningOrder
)
router.get('/orders/:id/documents', requireEmployee, assignedRefiningOrder, getRefiningDocuments)
router.get(
  '/orders/:id/documents/:kind',
  requireEmployee,
  assignedRefiningOrder,
  downloadRefiningDocument
)
router.post(
  '/orders/:id/documents/:kind',
  requireEmployee,
  assignedRefiningOrder,
  express.raw({ type: 'multipart/form-data', limit: '25mb' }),
  importRefiningDocument
)
router.get(
  '/orders/:id/settlement-lines',
  requireEmployee,
  assignedRefiningOrder,
  getRefiningSettlementLines
)
router.post(
  '/orders/:id/settlement-lines/parse',
  requireEmployee,
  assignedRefiningOrder,
  parseRefiningSettlement
)
router.post('/orders/:id/settle', requireEmployee, assignedRefiningOrder, settleRefiningOrder)
router.get('/orders/:id/lots', requireEmployee, assignedRefiningOrder, getRefiningLots)
router.post(
  '/orders/:id/lots',
  requireEmployee,
  assignedRefiningOrder,
  bodyLots,
  assignRefiningLots
)

export default router
