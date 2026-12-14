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
import { requireEmployee, requireUser } from '#shared/middleware/authMiddleware.ts'
import { readsBackCodes as serviceReadsBackCodes } from '#accounts/auth/service.ts'
import * as rules from '#accounts/auth/rules.ts'

const router = express.Router()

const adminWhenQueried: RequestHandler = (req: Request, res: Response, next: NextFunction) =>
  req.query.number || req.query.email ? requireEmployee(req, res, next) : next()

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
if (readsBackCodes) router.get('/last_code', requireReadbackMarker, adminWhenQueried, lastCode)

if (rules.readbackGate() === 'keyed') router.get('/readback_key', readbackKey)

if (process.env.NODE_ENV !== 'production') router.get('/auth_fakes', authFakes)

export default router
