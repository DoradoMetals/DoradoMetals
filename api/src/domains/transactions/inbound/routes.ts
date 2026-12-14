import express from 'express'
import { requireParentAssigned, requireAssigned } from '#crm/assignments/guard.ts'
import {
  confirmMatch,
  listCandidates,
  listUnmatched,
  recordWire,
  syncFeed,
  unmatch,
} from '#transactions/inbound/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const inboundAssigned = requireParentAssigned('inbound')
const bodyOrderAssigned = requireAssigned('order', 'order_id', 'query-and-body')
const candidateOrder = requireAssigned('order', 'order_id', 'query-and-body')
const router = express.Router()

router.get('/unmatched', requireEmployee, listUnmatched)
router.get('/candidates', requireEmployee, candidateOrder, listCandidates)
router.post('/wire', requireEmployee, bodyOrderAssigned, recordWire)
router.post('/sync', requireEmployee, syncFeed)
router.post('/:id/match', requireEmployee, inboundAssigned, bodyOrderAssigned, confirmMatch)
router.post('/:id/unmatch', requireEmployee, inboundAssigned, unmatch)

export default router
