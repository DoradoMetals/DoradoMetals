import query from '#shared/db/query.ts'
import { sqlFrom } from '#shared/db/sql.ts'
import type { Executor } from '#shared/db/executor.ts'
import { CancelledLabelRead } from '@dorado/contracts'
import type { CancelledLabelReason } from '@dorado/contracts'

const sql = sqlFrom(import.meta.dirname)

export async function getOne(
  id: string,
  executor?: Executor
): Promise<CancelledLabelRead | undefined> {
  const { rows } = await query(sql('get_one'), [id], executor)
  return rows[0] ? CancelledLabelRead.parse(rows[0]) : undefined
}

export async function listFor(
  shipment_id: string,
  executor?: Executor
): Promise<CancelledLabelRead[]> {
  const { rows } = await query(sql('list_for'), [shipment_id], executor)
  return rows.map((row) => CancelledLabelRead.parse(row))
}

export async function retire(
  shipment_id: string,
  tracking_number: string,
  reason: CancelledLabelReason,
  executor?: Executor
): Promise<boolean> {
  const { rowCount } = await query(sql('retire'), [shipment_id, tracking_number, reason], executor)
  return rowCount === 1
}
