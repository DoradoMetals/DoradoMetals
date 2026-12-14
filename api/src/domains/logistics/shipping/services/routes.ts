import express from 'express'

import {
  create,
  getAll,
  getOne,
  getByCarrier,
  getOffered,
  getSaleOptions,
  patchService,
  remove,
} from '#logistics/shipping/services/controller.ts'

import { requireEmployee, requireUser } from '#shared/middleware/authMiddleware.ts'

const router = express.Router()

router.get('/sale_options', getSaleOptions)

router.get('/get', requireUser, getAll)
router.get('/get_by_carrier', requireUser, getByCarrier)
router.get('/offered', requireUser, getOffered)

router.get('/get_one', requireEmployee, getOne)
router.post('/create', requireEmployee, create)
router.patch('/:id', requireEmployee, patchService)
router.delete('/delete', requireEmployee, remove)

export default router
