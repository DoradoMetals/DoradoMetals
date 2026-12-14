import express from 'express'

import { create, getAll, getOne, remove, update } from '#logistics/shipping/carriers/controller.ts'

import { requireEmployee, requireUser } from '#shared/middleware/authMiddleware.ts'

const router = express.Router()

router.get('/get', requireUser, getAll)

router.get('/get_one', requireEmployee, getOne)
router.post('/create', requireEmployee, create)
router.post('/update', requireEmployee, update)
router.delete('/delete', requireEmployee, remove)

export default router
