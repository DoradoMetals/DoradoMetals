import path from 'node:path'
import query from '#shared/db/query.ts'
import { expression, sqlFrom } from '#shared/db/sql.ts'
import type { Executor } from '#shared/db/executor.ts'
import { VIEW as LOCK_VIEW } from '#db/spots/locks/repo.ts'
import {
  MetalSpot,
  SpotBoard,
  type SpotTickerRow,
  type SpotActivity,
  type SpotPrice,
} from '@dorado/contracts'

const sql = sqlFrom(import.meta.dirname)
const adjustmentsSql = sqlFrom(path.join(import.meta.dirname, 'adjustments'))
const ordersSql = sqlFrom(path.join(import.meta.dirname, '..', 'orders'))

const METAL_SQL = sql('metal')
  .replace('/*__adjustments__*/', expression(adjustmentsSql('view')))
  .replace('/*__locks__*/', LOCK_VIEW)
const ACTIVITY_SQL = sql('activity').replace(
  '/*__order_reference__*/',
  expression(ordersSql('order_reference'))
)

export async function list(executor?: Executor): Promise<SpotPrice[]> {
  const { rows } = await query<SpotPrice>(sql('get_all'), [], executor)
  return rows
}

export async function board(executor?: Executor): Promise<SpotBoard> {
  const { rows } = await query<{ board: unknown }>(sql('board'), [], executor)
  return SpotBoard.parse(rows[0]?.board)
}

export async function ticker(executor?: Executor): Promise<SpotTickerRow[]> {
  const { rows } = await query<SpotTickerRow>(sql('ticker'), [], executor)
  return rows
}

export async function metal(metal_id: string, executor?: Executor): Promise<MetalSpot | undefined> {
  const { rows } = await query<{ metal: unknown }>(METAL_SQL, [metal_id], executor)
  return rows[0] ? MetalSpot.parse(rows[0].metal) : undefined
}

export async function activity(
  metal_id: string,
  days: number,
  executor?: Executor
): Promise<SpotActivity[]> {
  const { rows } = await query<SpotActivity>(ACTIVITY_SQL, [metal_id, days], executor)
  return rows
}
