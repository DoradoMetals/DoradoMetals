import query from '#shared/db/query.ts'
import { buildUpdate } from '#shared/db/patch.ts'
import { sqlFrom } from '#shared/db/sql.ts'
import { columnsOf, returningOf } from '#shared/db/columns.ts'
import { ORDER_STATE } from '#db/orders/repo.ts'
import { AssignmentRule, AssignmentRulePatch } from '@dorado/contracts'
import type {
  Assignment,
  AssignmentRuleMember,
  AssignmentRuleMemberPatch,
  AssignmentRuleNew,
  AssignmentSubjectKind,
} from '@dorado/contracts'
import type { Executor } from '#shared/db/executor.ts'

const sql = sqlFrom(import.meta.dirname)

const CHOOSE_SQL = sql('choose').replaceAll('/*__order_state__*/', ORDER_STATE)
const PATCHABLE = columnsOf(AssignmentRulePatch)
const RETURNING = returningOf(AssignmentRule)

export async function list(executor?: Executor): Promise<AssignmentRule[]> {
  const { rows } = await query<AssignmentRule>(sql('list'), [], executor)
  return rows
}

export async function getOne(id: string, executor?: Executor): Promise<AssignmentRule | undefined> {
  const { rows } = await query<AssignmentRule>(sql('get_one'), [id], executor)
  return rows[0]
}

export async function create(row: AssignmentRuleNew, executor?: Executor): Promise<AssignmentRule> {
  const { rows } = await query<AssignmentRule>(
    sql('create'),
    [row.subject_kind, row.strategy, row.enabled ?? null],
    executor
  )
  return rows[0]!
}

export async function update(
  id: string,
  patch: AssignmentRulePatch,
  executor?: Executor
): Promise<AssignmentRule | undefined> {
  const built = buildUpdate({
    table: 'crm.assignment_rules',
    allowed: PATCHABLE,
    patch,
    where: { id },
    casts: { strategy: 'crm.assignment_strategy' },
    returning: RETURNING,
  })
  if (!built) return await getOne(id, executor)
  const { rows } = await query<AssignmentRule>(built.text, built.values, executor)
  return rows[0]
}

export async function members(
  rule_id: string,
  executor?: Executor
): Promise<AssignmentRuleMember[]> {
  const { rows } = await query<AssignmentRuleMember>(sql('members'), [rule_id], executor)
  return rows
}

export async function putMember(
  rule_id: string,
  member: AssignmentRuleMemberPatch,
  executor?: Executor
): Promise<AssignmentRuleMember> {
  const { rows } = await query<AssignmentRuleMember>(
    sql('put_member'),
    [rule_id, member.employee_user_id, member.weight ?? null],
    executor
  )
  return rows[0]!
}

export async function removeMember(
  rule_id: string,
  employee_user_id: string,
  executor?: Executor
): Promise<boolean> {
  const { rowCount } = await query(sql('remove_member'), [rule_id, employee_user_id], executor)
  return rowCount === 1
}

export async function choose(
  kind: AssignmentSubjectKind,
  subject_id: string,
  executor?: Executor
): Promise<Pick<Assignment, 'assigned_to_id' | 'rule_id'> | undefined> {
  const { rows } = await query<Pick<Assignment, 'assigned_to_id' | 'rule_id'>>(
    CHOOSE_SQL,
    [kind, subject_id],
    executor
  )
  return rows[0]
}
