import query from '#shared/db/query.ts'
import { sqlFrom } from '#shared/db/sql.ts'
import type {
  Assignment,
  AssignmentParentKind,
  AssignmentPatch,
  AssignmentSubject,
} from '@dorado/contracts'
import { canonicalUuid } from '#shared/utils/uuid.ts'
import type { Executor } from '#shared/db/executor.ts'

const sql = sqlFrom(import.meta.dirname)

export async function create(row: AssignmentPatch, executor?: Executor): Promise<Assignment> {
  const { rows } = await query<Assignment>(
    sql('create'),
    [
      row.user_id,
      row.lead_id,
      row.order_id ?? null,
      row.refining_order_id ?? null,
      row.assigned_to_id,
      row.rule_id ?? null,
    ],
    executor
  )
  return rows[0]!
}

export async function createForSubject(
  kind: AssignmentSubject,
  subject_id: string,
  assigned_to_id: string | null,
  rule_id: string | null,
  executor?: Executor
): Promise<Assignment> {
  const { rows } = await query<Assignment>(
    sql('create_for_subject'),
    [kind, subject_id, assigned_to_id, rule_id],
    executor
  )
  return rows[0]!
}

export async function forSubject(
  user_id: string | null,
  lead_id: string | null,
  executor?: Executor
): Promise<Assignment[]> {
  const { rows } = await query<Assignment>(sql('for_subject'), [user_id, lead_id], executor)
  return rows
}

export async function assigneeOf(
  kind: AssignmentSubject,
  id: string,
  executor?: Executor
): Promise<Pick<Assignment, 'assigned_to_id'> | undefined> {
  const { rows } = await query<Pick<Assignment, 'assigned_to_id'>>(
    sql('assignee_of'),
    [kind, id],
    executor
  )
  return rows[0]
}

export async function parentAssigneeOf(
  kind: AssignmentParentKind,
  key: string,
  executor?: Executor
): Promise<Pick<Assignment, 'assigned_to_id'> | undefined> {
  const { rows } = await query<Pick<Assignment, 'assigned_to_id'>>(
    sql('parent_assignee_of'),
    [kind, key, canonicalUuid(key)],
    executor
  )
  return rows[0]
}

// True when the image is the employee's own upload or hangs off a subject
// assigned to them; undefined when there is no such image.
export async function imageHeldBy(
  image_id: string,
  viewer_id: string,
  executor?: Executor
): Promise<boolean | undefined> {
  const { rows } = await query<{ held: boolean }>(
    sql('image_held_by'),
    [image_id, viewer_id],
    executor
  )
  return rows[0]?.held
}
