import type { Request } from 'express'

export function callerId(req: Request): string {
  const id = req.user?.id
  if (!id) {
    const err: Error & { statusCode?: number } = new Error(
      'no session - this endpoint needs a signed-in caller'
    )
    err.statusCode = 401
    throw err
  }
  return id
}

export function param(req: { params: Record<string, unknown> }, name: string): string {
  return requiredParam(req.params[name], name)
}

export function requiredParam(value: unknown, name: string): string {
  const s = typeof value === 'string' ? value : undefined
  if (!s) {
    const err: Error & { statusCode?: number } = new Error(`${name} is required`)
    err.statusCode = 400
    throw err
  }
  return s
}

// Ruling 155: the id a staff list is scoped to. An employee sees only rows
// assigned to them, so their id is the scope; an owner (and any non-staff
// caller, whose own guards scope them) is unscoped, NULL.
export function viewerScope(req: Request): string | null {
  return req.user?.role === 'employee' ? (req.user.id ?? null) : null
}
