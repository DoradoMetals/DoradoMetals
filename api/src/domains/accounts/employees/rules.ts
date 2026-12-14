import { Conflict, NotFound } from '#shared/errors.ts'
import type { EmployeeSummary, Role, User } from '@dorado/contracts'

// An employee is a staff user: role employee or owner.
export function assertStaff(user: User | undefined, id: string): void {
  if (!user || (user.role !== 'employee' && user.role !== 'owner')) {
    throw new NotFound(`no employee ${id}`)
  }
}

export function assertEmployee(
  row: EmployeeSummary | undefined,
  id: string
): asserts row is EmployeeSummary {
  if (!row) throw new NotFound(`no employee ${id}`)
}

// auth.employees.enabled follows the role: moving a user onto the staff
// enables them (unless the owner says otherwise in the same patch), moving
// them off disables them; with no role change, only an explicit enabled
// writes (null leaves it as it is).
export function enabledFor(role: Role | undefined, enabled: boolean | undefined): boolean | null {
  if (role === 'user' || role === 'verified_user') return false
  if (role !== undefined) return enabled ?? true
  return enabled ?? null
}

// There is always an owner who can sign in. `owner_ids` is the owners who can
// sign in, as the writing transaction reads them (every owner row locked); a
// change that takes the only one of them out of that set leaves none. A role
// other than owner does, and so does a ban that is in force afterwards
// (`banned`). Ids are the same id in either case.
export function assertAnOwnerRemains(
  owner_ids: string[],
  user_id: string,
  role: Role | undefined,
  banned = false
): void {
  const leaves = (role !== undefined && role !== 'owner') || banned
  if (!leaves) return
  if (owner_ids.length === 1 && owner_ids[0]!.toLowerCase() === user_id.toLowerCase()) {
    throw new Conflict('there must always be an owner who can sign in - name another owner first')
  }
}
