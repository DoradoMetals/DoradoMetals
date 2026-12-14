import express from 'express'
import { completeFakeLink } from '#transactions/banks/controller.ts'
import { requireOwner } from '#shared/middleware/authMiddleware.ts'

// The fake provider's completion, mounted only where the fake answers and
// never in production (see plaid.fakeCompletionAllowed). It names a link,
// not its customer, so no employee scope reaches it: the owner's (ruling 155).
const router = express.Router()

router.post('/', requireOwner, completeFakeLink)

export default router
