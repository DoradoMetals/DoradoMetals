import express from 'express'
import type { NextFunction, Request, RequestHandler, Response } from 'express'

import {
  authFakes,
  changeEmail,
  changePhone,
  confirmChange,
  deleteAccount,
  getAccount,
  lastCode,
  patchAccount,
  readbackKey,
  requireReadbackMarker,
  sendCode,
  session,
  signUp,
  stepUp,
  verifyCode,
} from '#accounts/auth/controller.ts'
import { requireOwner, requireUser } from '#shared/middleware/authMiddleware.ts'
import { readsBackCodes as serviceReadsBackCodes } from '#accounts/auth/service.ts'
import * as rules from '#accounts/auth/rules.ts'

const router = express.Router()

// Reading back the code for a named number or email is the owner's; with
// neither named, the route answers for the browser's own cookie.
const ownerWhenQueried: RequestHandler = (req: Request, res: Response, next: NextFunction) =>
  req.query.number || req.query.email ? requireOwner(req, res, next) : next()

router.post('/send_code', sendCode)
router.post('/verify_code', verifyCode)
router.post('/sign_up', signUp)
router.post('/step_up', requireUser, stepUp)
router.post('/change_email', requireUser, changeEmail)
router.post('/change_phone', requireUser, changePhone)
router.post('/confirm_change', requireUser, confirmChange)
router.get('/session', requireUser, session)
router.get('/me', requireUser, getAccount)
router.patch('/me', requireUser, patchAccount)
router.delete('/', requireUser, deleteAccount)

export const readsBackCodes = serviceReadsBackCodes()
if (readsBackCodes) router.get('/last_code', requireReadbackMarker, ownerWhenQueried, lastCode)

if (rules.readbackGate() === 'keyed') router.get('/readback_key', readbackKey)

if (process.env.NODE_ENV !== 'production') router.get('/auth_fakes', authFakes)

export default router
