import express from 'express'
import { requireAssigned } from '#crm/assignments/guard.ts'
import {
  createLinkToken,
  linkByMicroDeposits,
  linkFromPlaid,
  listBankLinks,
  recordVaultedLink,
  verifyMicroDeposits,
} from '#transactions/banks/controller.ts'
import { requireEmployee, requireUser } from '#shared/middleware/authMiddleware.ts'

const customerNamed = requireAssigned('customer', 'user_id', 'query-and-body')
const router = express.Router()

router.get('/', requireUser, customerNamed, listBankLinks)
router.post('/link_token', requireUser, customerNamed, createLinkToken)
router.post('/vaulted', requireEmployee, customerNamed, recordVaultedLink)
router.post('/link', requireUser, customerNamed, linkFromPlaid)
router.post('/micro_deposits', requireUser, customerNamed, linkByMicroDeposits)
router.post('/:id/verify', requireUser, customerNamed, verifyMicroDeposits)

export default router
