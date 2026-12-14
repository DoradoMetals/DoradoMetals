import express from 'express'

import {
  createProduct,
  getProduct,
  listAdminProducts,
  listProducts,
  listTypes,
  updateProduct,
} from '#catalog/products/controller.ts'
import { requireEmployee } from '#shared/middleware/authMiddleware.ts'

const router = express.Router()

router.get('/types', requireEmployee, listTypes)
router.get('/admin', requireEmployee, listAdminProducts)
router.get('/', listProducts)
router.get('/:slug', getProduct)

router.post('/', requireEmployee, createProduct)
router.patch('/:id', requireEmployee, updateProduct)

export default router
