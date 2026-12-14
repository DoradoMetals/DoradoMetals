import { Forbidden, Invalid, NotAssigned, NotFound } from '#shared/errors.ts'
import type {
  Assignment,
  AssignmentRule,
  AssignmentSubject,
  EmployeeSummary,
  Image,
  User,
} from '@dorado/contracts'

// Ruling 155: an employee reaches only what is assigned to them. A subject
// that does not exist is left to the handler's own 404; one that exists and
// is not theirs is 403, because existence is no secret among staff.
export function assertAssigned(
  subject: Pick<Assignment, 'assigned_to_id'> | undefined,
  viewer_id: string,
  kind: AssignmentSubject,
  id: string
): void {
  if (subject && subject.assigned_to_id !== viewer_id) {
    throw new NotAssigned(`${kind} ${id} is not assigned to you - ask an owner`)
  }
}

// The subject of a manual assignment is named in the body, so a missing one
// is an invalid body, not a missing URL.
export function assertSubjectNamed(
  subject: Pick<Assignment, 'assigned_to_id'> | undefined,
  kind: AssignmentSubject,
  id: string
): void {
  if (!subject) throw new Invalid(`no ${kind} ${id} to assign`)
}

// Work is assigned to staff only: an owner, or an employee who is enabled. An
// employee with no auth.employees row is enabled (the session read says the
// same), so `employee` is undefined for them.
export function assertStaffAssignee(
  user: User | undefined,
  employee: Pick<EmployeeSummary, 'enabled'> | undefined,
  id: string
): void {
  const enabled = employee === undefined || employee.enabled
  const staff = user?.role === 'owner' || (user?.role === 'employee' && enabled)
  if (!staff) throw new Invalid(`${id} is not an enabled employee or an owner`)
}

// A customer is never assigned to their own id, even when they are also staff.
export function assertNotOwnCustomer(
  kind: AssignmentSubject,
  subject_id: string | null,
  assigned_to_id: string
): void {
  if (kind === 'customer' && subject_id?.toLowerCase() === assigned_to_id.toLowerCase()) {
    throw new Invalid('a customer is not assigned to their own id')
  }
}

export function assertWritten(written: boolean, kind: AssignmentSubject, id: string): void {
  if (!written) throw new NotFound(`no ${kind} ${id}`)
}

export function assertMemberRemoved(removed: boolean, rule_id: string, user_id: string): void {
  if (!removed) throw new NotFound(`${user_id} is not on assignment rule ${rule_id}`)
}

// Ruling 155: assigning and reassigning is the owner's. A write that names
// assigned_to_id from anyone else is refused.
export function assertOwnerAssigns(is_owner: boolean, body: object): void {
  if (!is_owner && 'assigned_to_id' in body) {
    throw new Forbidden('only an owner assigns or reassigns')
  }
}

// Decision D2: on a create an employee may name themself as the assignee and
// nobody else; an owner names any staff member. A row that exists keeps
// assertOwnerAssigns, so an employee never moves one, not even to themself.
export function assertAssignsOnCreate(
  is_owner: boolean,
  viewer_id: string,
  body: Partial<Pick<Assignment, 'assigned_to_id'>>
): void {
  if (!is_owner && 'assigned_to_id' in body && body.assigned_to_id !== viewer_id) {
    throw new Forbidden('only an owner assigns or reassigns')
  }
}

export function assertRule(
  rule: AssignmentRule | undefined,
  id: string
): asserts rule is AssignmentRule {
  if (!rule) throw new NotFound(`no assignment rule ${id}`)
}

export function assignmentMoved(
  before: string | null,
  patch: Partial<Pick<Assignment, 'assigned_to_id'>>
): boolean {
  return 'assigned_to_id' in patch && (patch.assigned_to_id ?? null) !== before
}

export function assertParentAssigned(
  parent: Pick<Assignment, 'assigned_to_id'> | undefined,
  viewer_id: string,
  kind: string,
  key: string
): void {
  if (parent && parent.assigned_to_id !== viewer_id) {
    throw new NotAssigned(`${kind} ${key} belongs to a subject not assigned to you - ask an owner`)
  }
}

// A stored image is reached through what it hangs off: an employee reads their
// own upload, or an image on a subject assigned to them. An image that does not
// exist is left to the handler's own 404.
export function assertImageHeld(held: boolean | undefined, key: string): void {
  if (held === false) {
    throw new NotAssigned(`image ${key} is not yours and hangs off nothing assigned to you`)
  }
}

// An employee links to a lot or a lead item only an image they uploaded: another
// person's image, linked, would be served as the employee's own.
export function assertOwnUpload(
  image: Pick<Image, 'user_id'> | undefined,
  viewer_id: string,
  key: string
): void {
  if (image && image.user_id !== viewer_id) {
    throw new NotAssigned(`image ${key} is not your upload - ask an owner`)
  }
}
