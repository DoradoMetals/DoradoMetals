import * as assignments from '#db/crm/assignments/repo.ts'
import * as assignmentRules from '#db/crm/assignment-rules/repo.ts'
import * as authUsers from '#db/auth/users/repo.ts'
import * as employees from '#db/auth/employees/repo.ts'
import * as leads from '#db/leads/repo.ts'
import * as orders from '#db/orders/repo.ts'
import * as users from '#db/users/repo.ts'
import * as refiningOrders from '#db/refining/orders/repo.ts'
import * as rules from '#crm/assignments/rules.ts'
import withTransaction from '#shared/db/withTransaction.ts'
import type {
  AssignBody,
  Assignment,
  AssignmentPatch,
  AssignmentRule,
  AssignmentRuleMember,
  AssignmentRuleMemberPatch,
  AssignmentRuleNew,
  AssignmentRulePatch,
  AssignmentParentKind,
  AssignmentSubject,
  AssignmentSubjectKind,
} from '@dorado/contracts'
import type { Executor } from '#shared/db/executor.ts'
import type { PoolClient } from 'pg'

export async function record(row: AssignmentPatch, tx: Executor): Promise<Assignment> {
  return await assignments.create(row, tx)
}

// Writes the assignee onto the subject's own row, through the repo of the
// table that owns it, and records the assignment.
async function write(
  kind: AssignmentSubject,
  id: string,
  assigned_to_id: string | null,
  rule_id: string | null,
  tx: PoolClient
): Promise<Assignment> {
  const patch = { assigned_to_id }
  switch (kind) {
    case 'lead':
      rules.assertWritten(Boolean(await leads.update(id, patch, tx)), kind, id)
      break
    case 'order':
      rules.assertWritten(await orders.update(id, patch, {}, tx), kind, id)
      break
    case 'customer':
      rules.assertWritten(await users.updateFacts(id, patch, tx), kind, id)
      break
    case 'refining_order':
      rules.assertWritten(Boolean(await refiningOrders.update(id, patch, tx)), kind, id)
      break
  }
  return await assignments.createForSubject(kind, id, assigned_to_id, rule_id, tx)
}

// A write that changed assigned_to_id directly (an owner's PATCH) is an
// assignment too, and leaves its row (ruling 156).
export async function recordMove(
  kind: AssignmentSubject,
  id: string,
  before: string | null,
  patch: Partial<Pick<Assignment, 'assigned_to_id'>>,
  tx: PoolClient
): Promise<void> {
  if (!rules.assignmentMoved(before, patch)) return
  await assertAssignable(patch.assigned_to_id, kind, id, tx)
  await assignments.createForSubject(kind, id, patch.assigned_to_id ?? null, null, tx)
}

// Ruling 156: a new subject is assigned in its creator's transaction. A
// parent assignee wins (the lead's on conversion, passed in; the customer's
// for an order, found in SQL); otherwise the kind's enabled rule picks. No
// rule, a disabled rule or no eligible member assigns nothing, unless the
// creator is an employee: then fallback_id, their own id, takes the subject
// (decision D2), so what they make is never out of their own reach.
export async function autoAssign(
  kind: AssignmentSubjectKind,
  id: string,
  tx: PoolClient,
  parent_assignee_id: string | null = null,
  fallback_id: string | null = null
): Promise<Assignment | null> {
  if (parent_assignee_id) return await write(kind, id, parent_assignee_id, null, tx)
  const choice = await assignmentRules.choose(kind, id, tx)
  if (choice?.assigned_to_id) {
    return await write(kind, id, choice.assigned_to_id, choice.rule_id, tx)
  }
  if (fallback_id) return await write(kind, id, fallback_id, null, tx)
  return null
}

// Work is assigned to staff: an owner, or an employee who is enabled; never a
// customer. Every rule member and every named assignee is read here.
export async function assertStaffAssignee(id: string, executor?: Executor): Promise<void> {
  rules.assertStaffAssignee(
    await authUsers.getOne(id, executor),
    await employees.getOne(id, executor),
    id
  )
}

// The one check on a name. Every way to name an assignee asks it before the
// write: a create or a change of an order, a refiner order, a lead or a
// customer, the bulk lead assign, and the owner's own assignment. `subject_id`
// is NULL for a subject not yet written. Nobody (or null) clears the assignee
// and needs no check. Anyone named, the caller included, is looked up: the
// assignee is an enabled employee or an owner.
export async function assertAssignable(
  assigned_to_id: string | null | undefined,
  kind: AssignmentSubject,
  subject_id: string | null,
  executor?: Executor
): Promise<void> {
  if (!assigned_to_id) return
  rules.assertNotOwnCustomer(kind, subject_id, assigned_to_id)
  await assertStaffAssignee(assigned_to_id, executor)
}

// A refiner order has no rule: its assignee is the one its creator named (an
// owner's choice, or an employee's own id), else the employee who made it
// (decision D2). It leaves its assignment row, with no rule (ruling 156).
export async function assignRefiningOrder(
  id: string,
  named_id: string | null,
  creator_id: string | null,
  tx: PoolClient
): Promise<Assignment | null> {
  const assignee = named_id ?? creator_id
  return assignee ? await write('refining_order', id, assignee, null, tx) : null
}

// An owner assigns or reassigns by hand: no rule, the owner is the actor.
// Reassigning a customer leaves their existing orders where they are.
export async function assign(body: AssignBody): Promise<Assignment> {
  return withTransaction(async (tx) => {
    await assertAssignable(body.assigned_to_id, body.subject_kind, body.subject_id, tx)
    rules.assertSubjectNamed(
      await assignments.assigneeOf(body.subject_kind, body.subject_id, tx),
      body.subject_kind,
      body.subject_id
    )
    return await write(body.subject_kind, body.subject_id, body.assigned_to_id, null, tx)
  })
}

export async function listRules(): Promise<AssignmentRule[]> {
  return await assignmentRules.list()
}

export async function createRule(row: AssignmentRuleNew): Promise<AssignmentRule> {
  return withTransaction(async (tx) => await assignmentRules.create(row, tx))
}

export async function patchRule(id: string, patch: AssignmentRulePatch): Promise<AssignmentRule> {
  return withTransaction(async (tx) => {
    const row = await assignmentRules.update(id, patch, tx)
    rules.assertRule(row, id)
    return row
  })
}

export async function ruleMembers(rule_id: string): Promise<AssignmentRuleMember[]> {
  rules.assertRule(await assignmentRules.getOne(rule_id), rule_id)
  return await assignmentRules.members(rule_id)
}

export async function putRuleMember(
  rule_id: string,
  member: AssignmentRuleMemberPatch
): Promise<AssignmentRuleMember> {
  return withTransaction(async (tx) => {
    rules.assertRule(await assignmentRules.getOne(rule_id, tx), rule_id)
    await assertStaffAssignee(member.employee_user_id, tx)
    return await assignmentRules.putMember(rule_id, member, tx)
  })
}

export async function removeRuleMember(rule_id: string, employee_user_id: string): Promise<void> {
  return withTransaction(async (tx) => {
    rules.assertRule(await assignmentRules.getOne(rule_id, tx), rule_id)
    rules.assertMemberRemoved(
      await assignmentRules.removeMember(rule_id, employee_user_id, tx),
      rule_id,
      employee_user_id
    )
  })
}

// For a write that may carry assigned_to_id (lead, order, refiner order):
// assigning is the owner's, whatever route the assignee arrives by.
export const assertOwnerAssigns = rules.assertOwnerAssigns

// For a create that may carry assigned_to_id: an employee may name themself.
export const assertAssignsOnCreate = rules.assertAssignsOnCreate

// For a handler that names its subject in code rather than in the URL (a
// fulfillment's owner check): an employee must hold the parent.
export async function assertEmployeeHolds(
  kind: AssignmentParentKind,
  key: string,
  viewer_id: string
): Promise<void> {
  rules.assertParentAssigned(await assignments.parentAssigneeOf(kind, key), viewer_id, kind, key)
}

// True when the subject exists and is assigned to the viewer.
export async function holdsSubject(
  kind: AssignmentSubject,
  id: string,
  viewer_id: string
): Promise<boolean> {
  return (await assignments.assigneeOf(kind, id))?.assigned_to_id === viewer_id
}

export async function assertEmployeeHoldsSubject(
  kind: AssignmentSubject,
  id: string,
  viewer_id: string
): Promise<void> {
  rules.assertAssigned(await assignments.assigneeOf(kind, id), viewer_id, kind, id)
}
