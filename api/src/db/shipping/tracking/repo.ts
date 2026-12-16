import query from '#shared/db/query.ts'
import { sqlFrom } from '#shared/db/sql.ts'
import type { Executor } from '#shared/db/executor.ts'
import type { TrackingEvent } from '#providers/fedex/utils/parsing.ts'

const sql = sqlFrom(import.meta.dirname)

export async function replace(
  events: TrackingEvent[],
  shipment_id: string,
  cancelled_label_id: string | null,
  executor?: Executor
): Promise<number> {
  await query(
    sql('replace'),
    [
      shipment_id,
      cancelled_label_id,
      events.map((e) => e.status ?? null),
      events.map((e) => e.location ?? null),
      events.map((e) => e.date ?? null),
    ],
    executor
  )
  return events.length
}
