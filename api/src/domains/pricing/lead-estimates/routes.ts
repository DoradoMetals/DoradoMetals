import express from 'express'
import { requireAssigned } from '#crm/assignments/guard.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import * as controller from '#pricing/lead-estimates/controller.ts'

const leadAssigned = requireAssigned('lead', 'leadId')
// The totals name their leads in the query, as a repeated key or a comma list.
const queryLeads = requireAssigned('lead', 'lead_ids', 'query-and-body')
const router = express.Router()

router.get('/', requireEmployee, queryLeads, controller.getTotals)
router.get('/:leadId', requireEmployee, leadAssigned, controller.getOne)

export default router
