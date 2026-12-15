import { BadRequest, Conflict, Invalid, NotFound } from '#shared/errors.ts'
import { usPhoneOf } from '#accounts/auth/rules.ts'
import { SmsConsentMethod } from '@dorado/contracts'
import type { AdminUser, User, UserPatch } from '@dorado/contracts'

export function assertUser<T>(row: T | null | undefined, id: string): asserts row is T {
  if (!row) throw new NotFound(`no user ${id}`)
}

export function assertWritten(written: boolean, id: string): void {
  if (!written) throw new NotFound(`no user ${id}`)
}

export function assertBanReasonGiven(patch: UserPatch): void {
  if (patch.banned !== true) return
  const reason = patch.ban_reason?.trim() ?? ''
  if (reason.length < 3) {
    throw new Invalid('banning a customer needs a written ban_reason')
  }
}

// The text of the expiry a patch names, or null when it names none or names null.
export const expiryTextOf = (patch: UserPatch): string | null => patch.ban_expires ?? null

// The database's reading of that text (null: it does not read it) is the answer
// before anything is written.
export function assertExpiryRead(read: string | null): asserts read is string {
  if (read === null) throw new BadRequest('the expiry is not a time the database reads')
}

// Whether the patch names a ban fact. The database judges what is stored, so
// such a patch is checked by reading the owners who can sign in after the write.
export function namesBan(patch: UserPatch): boolean {
  return 'banned' in patch || 'ban_expires' in patch
}

export const setsBan = (patch: UserPatch): boolean => patch.banned === true

export function assignmentMoved(user: AdminUser, patch: UserPatch): boolean {
  if (!('assigned_to_id' in patch)) return false
  return (patch.assigned_to_id ?? null) !== user.assigned_to_id
}

export function assertEmailPresent(email: string | null | undefined): asserts email is string {
  if (!email || !email.trim()) {
    throw new Invalid('a new customer needs an email')
  }
}

export const emailOf = (email: string): string => email.trim().toLowerCase()

export function phoneOf(phone: string | null): string | null {
  if (!phone?.trim()) return null
  const e164 = usPhoneOf(phone)
  if (!e164) throw new Invalid('a phone number must be a US number, such as (512) 555-0134')
  return e164
}

export function assertEmailAvailable(existing: User | undefined, email: string): void {
  if (existing) throw new Conflict(`a customer already exists with email ${email}`)
}

export function assertPhoneAvailable(existing: User | undefined, phone: string): void {
  if (existing) throw new Conflict(`a customer already exists with phone ${phone}`)
}

export function smsConsentMethodOf(value: string | null | undefined): SmsConsentMethod | null {
  const parsed = SmsConsentMethod.nullable().safeParse(value ?? null)
  return parsed.success ? parsed.data : null
}

export function assertApplied(changed: unknown, what: string): void {
  if (!changed) throw new Conflict(`${what} changed nothing`)
}
