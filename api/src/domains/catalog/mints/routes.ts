import express from 'express'
import { listMints } from '#catalog/mints/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const router = express.Router()

router.get('/', requireEmployee, listMints)

export default router
