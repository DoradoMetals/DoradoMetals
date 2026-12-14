import express from 'express'

import {
  getRate,
  listAdminRates,
  listChanges,
  listPay,
  listTiers,
  replaceBands,
} from '#pricing/rates/controller.ts'
import { generateRateSheet } from '#documents/pdfs/controller.ts'
import { requireEmployee, requireOwner } from '#shared/middleware/authMiddleware.ts'

const router = express.Router()

router.get('/tiers', listTiers)
router.get('/admin', requireEmployee, listAdminRates)
router.get('/changes', requireEmployee, listChanges)
router.get('/sheet.pdf', requireEmployee, generateRateSheet)
router.get('/', listPay)
router.get('/:id', requireEmployee, getRate)
router.patch('/:metal_id', requireOwner, replaceBands)

export default router
