import express from 'express'

import { requireEmployee } from '#shared/middleware/authMiddleware.ts'
import { isFake as emailIsFake } from '#providers/resend/index.ts'
import * as controller from '#documents/outbox/controller.ts'

const router = express.Router()

export const outboxEnabled = emailIsFake() && process.env.NODE_ENV !== 'production'
if (outboxEnabled) {
  router.get('/', requireEmployee, controller.list)
  router.get('/:message_id', requireEmployee, controller.show)
}

export default router
