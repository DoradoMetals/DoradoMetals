import * as users from '#db/users/repo.ts'
import * as authUsers from '#db/auth/users/repo.ts'
import * as authSessions from '#db/auth/sessions/repo.ts'
import * as assignmentsService from '#crm/assignments/service.ts'
import * as employeesService from '#accounts/employees/service.ts'
import * as rules from '#accounts/users/rules.ts'
import withTransaction from '#shared/db/withTransaction.ts'
import { readBanExpiry } from '#shared/db/read-ban-expiry.ts'
import type { AdminUser, UserCreateFacts, UserName, UserPatch } from '@dorado/contracts'
import type { Executor } from '#shared/db/executor.ts'
import type { PoolClient } from 'pg'

export async function getUser(id: string, executor?: Executor): Promise<AdminUser | undefined> {
  return await users.getOne(id, executor)
}

export async function getAllUsers(viewer_id: string | null): Promise<AdminUser[]> {
  return await users.list(viewer_id)
}

export async function getAdminUsers(): Promise<AdminUser[]> {
  return await users.getAdmins()
}

export async function names(ids: string[]): Promise<UserName[]> {
  return await authUsers.names(ids)
}

export async function exists(id: string, executor?: Executor): Promise<boolean> {
  return await users.exists(id, executor)
}

export async function patch(id: string, body: UserPatch): Promise<AdminUser> {
  rules.assertBanReasonGiven(body)
  // The database reads a named expiry in a statement of its own, before the
  // transaction that writes it opens.
  const expiry = rules.expiryTextOf(body)
  if (expiry !== null) rules.assertExpiryRead(await readBanExpiry(expiry))
  return withTransaction(async (tx) => {
    // A ban fact is judged against the stored values, with the owners locked
    // before the user's row is read.
    if (rules.namesBan(body)) await employeesService.lockOwners(tx)
    const before = await users.getOne(id, tx)
    rules.assertUser(before, id)
    await employeesService.assertAnOwnerRemains(id, body.role, tx)
    if (rules.assignmentMoved(before, body)) {
      await assignmentsService.assertAssignable(body.assigned_to_id, 'customer', id, tx)
    }
    const written = await users.updateFacts(id, body, tx)
    rules.assertWritten(written, id)
    if (rules.namesBan(body)) await employeesService.assertAnOwnerCanSignIn(tx)
    if (rules.setsBan(body)) await authSessions.removeOfUser(id, null, tx)
    if (body.role !== undefined) await employeesService.followRole(id, body.role, tx)
    if (rules.assignmentMoved(before, body)) {
      await assignmentsService.record(
        { user_id: id, lead_id: null, assigned_to_id: body.assigned_to_id ?? null },
        tx
      )
    }
    const row = await users.getOne(id, tx)
    rules.assertUser(row, id)
    return row
  })
}

export async function createFromLead(facts: UserCreateFacts, tx: PoolClient): Promise<AdminUser> {
  rules.assertEmailPresent(facts.email)
  const email = rules.emailOf(facts.email)
  const phone_number = rules.phoneOf(facts.phone_number)
  const byEmail = await authUsers.byEmail(email, tx)
  rules.assertEmailAvailable(byEmail, email)
  if (phone_number) {
    const byPhone = await authUsers.byPhone(phone_number, tx)
    rules.assertPhoneAvailable(byPhone, phone_number)
  }
  const id = await users.create({ name: facts.name, email, phone_number }, tx)
  if (facts.sms_consent_at) {
    const method = rules.smsConsentMethodOf(facts.sms_consent_method)
    const consented = await authUsers.recordSmsConsent(id, facts.sms_consent_at, method, tx)
    rules.assertApplied(consented, 'the sms consent stamp')
  }
  const row = await users.getOne(id, tx)
  rules.assertUser(row, id)
  return row
}
