import query from '#shared/db/query.ts'
import { expression, sqlFrom } from '#shared/db/sql.ts'
import { HoldAtLocation, LocationView } from '@dorado/contracts'
import type { Executor } from '#shared/db/executor.ts'

const sql = sqlFrom(import.meta.dirname)
export const OFFICE = expression(sql('office'))
const GET_ALL = sql('get_all').replaceAll('/*__office__*/', OFFICE)
const IS_OFFICE = sql('is_office').replaceAll('/*__office__*/', OFFICE)

export async function getAll(
  organization_id: string | null,
  offices_only: boolean,
  executor?: Executor
): Promise<LocationView[]> {
  const { rows } = await query(GET_ALL, [organization_id, offices_only], executor)
  return rows.map((row) => LocationView.parse(row))
}

export async function isOffice(id: string, executor?: Executor): Promise<boolean> {
  const { rows } = await query<{ office: boolean }>(IS_OFFICE, [id], executor)
  return rows[0]?.office === true
}

export async function defaultReturn(executor?: Executor): Promise<HoldAtLocation | undefined> {
  const { rows } = await query(sql('default_return'), [], executor)
  return rows[0] === undefined ? undefined : HoldAtLocation.parse(rows[0])
}
