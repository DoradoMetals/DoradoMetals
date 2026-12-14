import express from 'express'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import { getOne, getAll, getPublic, create, update, remove } from '#crm/reviews/controller.ts'

const router = express.Router()

router.get('/public', getPublic)

router.get('/', requireEmployee, getAll)
router.post('/', requireEmployee, create)
router.get('/:id', requireEmployee, getOne)
router.patch('/:id', requireEmployee, update)
router.delete('/:id', requireEmployee, remove)

export default router
