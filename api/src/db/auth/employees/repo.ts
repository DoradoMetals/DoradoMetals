import query from '#shared/db/query.ts'
import { sqlFrom } from '#shared/db/sql.ts'
import { EmployeeSummary } from '@dorado/contracts'
import type { Executor } from '#shared/db/executor.ts'

const sql = sqlFrom(import.meta.dirname)

export async function getAll(executor?: Executor): Promise<EmployeeSummary[]> {
  const { rows } = await query(sql('get_all'), [], executor)
  return rows.map((row) => EmployeeSummary.parse(row))
}

export async function getOne(
  user_id: string,
  executor?: Executor
): Promise<EmployeeSummary | undefined> {
  const { rows } = await query(sql('get_one'), [user_id], executor)
  return rows[0] === undefined ? undefined : EmployeeSummary.parse(rows[0])
}

export async function setEnabled(
  user_id: string,
  enabled: boolean | null,
  executor?: Executor
): Promise<void> {
  await query(sql('set_enabled'), [user_id, enabled], executor)
}

export async function disable(user_id: string, executor?: Executor): Promise<void> {
  await query(sql('disable'), [user_id], executor)
}
