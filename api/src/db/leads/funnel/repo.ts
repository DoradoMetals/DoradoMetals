import query from '#shared/db/query.ts'
import { sqlFrom } from '#shared/db/sql.ts'
import { LeadAssignee, LeadFunnel, LeadSummary } from '@dorado/contracts'
import type { LeadSummaryWindow } from '@dorado/contracts'
import type { Executor } from '#shared/db/executor.ts'

const sql = sqlFrom(import.meta.dirname)

export async function get(executor?: Executor): Promise<LeadFunnel> {
  const { rows } = await query<{ funnel: unknown }>(sql('funnel'), [], executor)
  return LeadFunnel.parse(rows[0]?.funnel)
}

// $3 is the viewer (ruling 155): an employee's id keeps every count to their
// own leads, as the leads list does; NULL for an owner.
export async function summary(
  window: LeadSummaryWindow,
  viewer_id: string | null,
  executor?: Executor
): Promise<LeadSummary> {
  const { rows } = await query<{ summary: unknown }>(
    sql('summary'),
    [window.created_from ?? null, window.created_to ?? null, viewer_id],
    executor
  )
  return LeadSummary.parse(rows[0]?.summary)
}

export async function assignees(executor?: Executor): Promise<LeadAssignee[]> {
  const { rows } = await query(sql('assignees'), [], executor)
  return rows.map((row) => LeadAssignee.parse(row))
}
