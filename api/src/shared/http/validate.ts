import type { Request } from 'express'
import { z, type ZodType } from 'zod/v4'
import { refuseWith } from '#shared/http/refuse.ts'
import { param } from '#shared/http/caller.ts'
import { UUID_RE, canonicalUuid } from '#shared/utils/uuid.ts'

export const uuidLike = z.string().regex(UUID_RE, 'must be a uuid').toLowerCase()

function strictParse<T>(schema: ZodType<T>, value: unknown, subject?: string): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data

  const issue = result.error.issues[0]
  const path = issue?.path?.join('.') ?? ''
  const detail = path ? `"${path}" ${issue!.message}` : (issue?.message ?? 'is invalid')
  return refuseWith(400, subject ? `${subject}: ${detail}` : detail)
}

export function parseStrict<T>(schema: ZodType<T>, value: unknown, subject: string): T {
  return strictParse(schema, value, subject)
}

export function strictBody<T>(schema: ZodType<T>, body: unknown): T {
  return strictParse(schema, body ?? {})
}

// An id read from a request: the hyphenated uuid in either case, as its
// lower-case form; anything else is a 400, never passed on.
export function uuidValue(raw: unknown, name: string): string {
  return canonicalUuid(raw) ?? refuseWith(400, `"${name}" must be a uuid`)
}

// A key that is not an id (a phone number, a provider's reference): text, or a 400.
export function textValue(raw: unknown, name: string): string {
  return typeof raw === 'string' ? raw : refuseWith(400, `"${name}" must be text`)
}

export function uuidParam(req: { params: Record<string, unknown> }, name: string): string {
  return uuidValue(param(req as Request, name), name)
}

export function uuidField(body: Record<string, unknown> | undefined, name: string): string {
  return uuidValue(body?.[name], name)
}
