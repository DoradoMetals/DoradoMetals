import type { NextFunction, Request, RequestHandler, Response } from 'express'
import { sessions } from '#accounts/auth/session.ts'
import { fromNodeHeaders } from 'better-auth/node'
import { runWithActor } from '#shared/http/actor.ts'

export const requireAuth = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void | Response> => {
  try {
    if (!req.headers) {
      return res.status(400).json({ error: 'Bad Request', message: 'Headers are missing' })
    }

    const { session, reason } = await sessions.current(fromNodeHeaders(req.headers))

    if (!session || !session.user) {
      if (reason === 'banned') {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'This account is banned',
        })
      }
      return res.status(401).json({ error: 'Unauthorized' })
    }

    req.user = session.user
    req.sessionId = session.session?.id
    return runWithActor(session.user.id, () => next())
  } catch (error) {
    return res.status(500).json({ error: 'Internal Server Error' })
  }
}

const roleLevels = {
  user: 1,
  verified_user: 2,
  employee: 3,
  owner: 4,
} as const

type Role = keyof typeof roleLevels

const requireRole = (minimumRole: Role): RequestHandler => {
  if (!roleLevels[minimumRole]) {
    throw new Error(`Unknown role "${minimumRole}"`)
  }

  return async (req: Request, res: Response, next: NextFunction) => {
    await requireAuth(req, res, () => {
      const userRole = req.user?.role
      const userLevel = userRole && userRole in roleLevels ? roleLevels[userRole as Role] : 0
      const requiredLevel = roleLevels[minimumRole]

      if (userLevel < requiredLevel) {
        return res.status(403).json({
          error: 'Forbidden',
          message: `Access requires at least "${minimumRole}" privileges`,
        })
      }

      // Ruling 155: a disabled employee is read as a plain user by the session
      // read itself (db/auth/sessions/sql/freshness.sql), so the level check
      // above is the whole answer.
      next()
    })
  }
}

export const requireUser = requireRole('user')
export const requireVerifiedUser = requireRole('verified_user')
export const requireEmployee = requireRole('employee')
export const requireOwner = requireRole('owner')

type Caller = { user?: { role?: string | null } | null }

// Staff is an employee or an owner: who sees the staff view of a row. It
// follows the ladder, so a renamed staff role is one edit in one place.
export const isStaffRole = (role: string | null | undefined): boolean =>
  !!role && Object.hasOwn(roleLevels, role) && roleLevels[role as Role] >= roleLevels.employee

export const isStaff = (req: Caller): boolean => isStaffRole(req.user?.role)

export const isOwner = (req: Caller): boolean => req.user?.role === 'owner'
