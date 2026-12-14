import * as employees from '#db/auth/employees/repo.ts'
import * as authUsers from '#db/auth/users/repo.ts'
import * as users from '#db/users/repo.ts'
import * as rules from '#accounts/employees/rules.ts'
import withTransaction from '#shared/db/withTransaction.ts'
import type { Executor } from '#shared/db/executor.ts'
import type { EmployeePatch, EmployeeSummary, Role } from '@dorado/contracts'
import type { PoolClient } from 'pg'

// The caller's transaction reads the owners who can sign in (locking every
// owner) before it changes a role or bans a user, so the count it judges is the
// one the write will leave behind. `banned` is whether the user is banned once
// the write is done.
export async function assertAnOwnerRemains(
  user_id: string,
  role: Role | undefined,
  banned: boolean,
  tx: PoolClient
): Promise<void> {
  if (role === undefined && !banned) return
  rules.assertAnOwnerRemains(await authUsers.ownersWhoCanSignIn(tx), user_id, role, banned)
}

// An owner moving a user onto or off the staff (PATCH /api/users/:id with a
// role): staff gets an enabled auth.employees row, anyone else's is disabled.
export async function followRole(user_id: string, role: Role, tx: PoolClient): Promise<void> {
  if (rules.enabledFor(role, undefined)) return await employees.setEnabled(user_id, true, tx)
  await employees.disable(user_id, tx)
}

export async function list(executor?: Executor): Promise<EmployeeSummary[]> {
  return await employees.getAll(executor)
}

// Ruling 155: an owner enables or disables an employee, or moves them
// between employee and owner. `:id` is the employee's user id.
export async function patch(user_id: string, body: EmployeePatch): Promise<EmployeeSummary> {
  return withTransaction(async (tx) => {
    rules.assertStaff(await authUsers.getOne(user_id, tx), user_id)
    await assertAnOwnerRemains(user_id, body.role, false, tx)
    if (body.role !== undefined) await users.updateFacts(user_id, { role: body.role }, tx)
    await employees.setEnabled(user_id, rules.enabledFor(body.role, body.enabled), tx)
    const row = await employees.getOne(user_id, tx)
    rules.assertEmployee(row, user_id)
    return row
  })
}
