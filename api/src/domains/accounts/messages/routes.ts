import express from 'express'

import { requireReadbackMarker } from '#accounts/auth/controller.ts'
import { readsBackCodes } from '#accounts/auth/service.ts'
import { listMessages, showMessage } from '#accounts/messages/controller.ts'

const router = express.Router()

export const messagesEnabled = readsBackCodes()
if (messagesEnabled) {
  router.get('/messages', requireReadbackMarker, listMessages)
  router.get('/messages/:message_id', requireReadbackMarker, showMessage)
}

export default router
