import express from 'express'
import { requireAssigned } from '#crm/assignments/guard.ts'

import {
  list,
  getOne,
  create,
  update,
  remove,
  setDefault,
  suggest,
  lookup,
} from '#accounts/places/addresses/controller.ts'
import { requireUser } from '#shared/middleware/authMiddleware.ts'

const customerNamed = requireAssigned('customer', 'user_id', 'query-and-body')
const router = express.Router()

router.get('/suggestions', requireUser, customerNamed, suggest)
router.get('/suggestions/:place_id', requireUser, customerNamed, lookup)

router.get('/', requireUser, customerNamed, list)
router.post('/', requireUser, customerNamed, create)
router.get('/:id', requireUser, customerNamed, getOne)
router.patch('/:id', requireUser, customerNamed, update)
router.delete('/:id', requireUser, customerNamed, remove)
router.post('/:id/default', requireUser, customerNamed, setDefault)

export default router
