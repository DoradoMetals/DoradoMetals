import * as tracking from '#db/shipping/tracking/repo.ts'
import type { TrackingEvent } from '#providers/fedex/utils/parsing.ts'
import type { Executor } from '#shared/db/executor.ts'

export async function replaceEvents(
  events: TrackingEvent[],
  shipment_id: string,
  cancelled_label_id: string | null,
  tx: Executor
): Promise<number> {
  return await tracking.replace(events, shipment_id, cancelled_label_id, tx)
}
