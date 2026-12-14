import express from 'express'

import {
  getAllMethods,
  getMethods,
  getRefinerMethods,
} from '#logistics/fulfillments/methods/controller.ts'

import { requireEmployee, requireUser } from '#shared/middleware/authMiddleware.ts'

const router = express.Router()

router.get('/', requireUser, getMethods)
router.get('/all', requireEmployee, getAllMethods)
router.get('/refiner', requireEmployee, getRefinerMethods)

export default router
