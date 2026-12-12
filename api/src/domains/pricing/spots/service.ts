import * as spots from '#db/spots/repo.ts'
import * as metals from '#db/metals/repo.ts'
import * as sources from '#db/spots/sources/repo.ts'
import * as activeSources from '#db/spots/active-sources/repo.ts'
import * as adjustments from '#db/spots/adjustments/repo.ts'
import * as adjustmentHistory from '#db/spots/adjustment-history/repo.ts'
import * as settings from '#db/spots/settings/repo.ts'
import * as locks from '#db/spots/locks/repo.ts'
import * as orderSpots from '#orders/spots/service.ts'
import * as rules from '#pricing/spots/rules.ts'
import * as nfusion from '#providers/nfusion/feed.ts'
import * as current from '#db/spots/current/repo.ts'
import * as candles from '#db/spots/candles/repo.ts'
import * as ticks from '#db/spots/ticks/repo.ts'
import * as stream from '#pricing/spots/stream.ts'
import { setTimeout as sleep } from 'node:timers/promises'
import { reportError } from '#shared/observability/report.ts'
import { observe } from '#shared/observe.ts'
import withTransaction from '#shared/db/withTransaction.ts'
import type { Executor } from '#shared/db/executor.ts'
import type {
  ActiveSpotSource,
  ActiveSpotSourcePatch,
  MetalSpot,
  SpotActivity,
  SpotAdjustmentChangeRead,
  SpotAdjustmentFilter,
  SpotAdjustmentPatch,
  SpotAdjustmentRead,
  SpotBoard,
  SpotCandle,
  SpotCandleQuery,
  SpotTickerRow,
  SpotFreezeBody,
  SpotLock,
  SpotLockFilter,
  SpotLockPage,
  SpotPrice,
  SpotSettings,
  SpotSettingsPatch,
  SpotSourcePatch,
  SpotSourceRead,
  SpotSparkline,
} from '@dorado/contracts'

export async function getSpotPrices(executor?: Executor): Promise<SpotPrice[]> {
  return await spots.list(executor)
}

export async function ticker(): Promise<SpotTickerRow[]> {
  return await spots.ticker()
}

export async function board(): Promise<SpotBoard> {
  return await spots.board()
}

export const SPARKLINE_POINTS = 48

export const RETRY_BACKOFF_MS = 250

const PROVIDED_SOURCES = [nfusion.SOURCE_ID]

function clientFor(source_id: string): typeof nfusion.fetchQuotes | undefined {
  return source_id === nfusion.SOURCE_ID ? nfusion.fetchQuotes : undefined
}

function reportUnstamped(source_id: string, stamped: boolean, written: number): void {
  if (stamped) return
  reportError({
    at: 'pricing.spots.updateSpotPrices',
    message:
      `the feed wrote ${written} quote(s) and spots.sources has no row named ` +
      `${source_id}, so the Spots screen reports no tick for it`,
    extra: { source_id, written },
  })
}

async function fetchWithRetry(
  source_id: string,
  fetchQuotes: typeof nfusion.fetchQuotes,
  retryDelayMs: number
) {
  const what = `pricing.spots.fetchQuotes.${source_id}`
  const first = await observe(what, fetchQuotes)
  if (first.ok) return first
  await sleep(retryDelayMs)
  return await observe(what, fetchQuotes)
}

async function pollSource(
  source_id: string,
  fetchQuotes: typeof nfusion.fetchQuotes,
  retryDelayMs: number
): Promise<number> {
  const polled = await sources.stampAttempt(source_id)
  const polledQuotes = await fetchWithRetry(source_id, fetchQuotes, retryDelayMs)
  if (!polledQuotes.ok) {
    reportUnstamped(
      source_id,
      polled && (await sources.recordFailure(source_id, polledQuotes.message)),
      0
    )
    return 0
  }
  const quotes = polledQuotes.value
  const known = new Set((await metals.list()).map((metal) => metal.id))

  const written = await withTransaction(async (tx) => {
    await ticks.addPartitions(tx)
    let count = 0
    for (const quote of quotes) {
      if (!known.has(quote.metal_id)) continue
      await current.upsert(source_id, quote, tx)
      await candles.roll(source_id, quote.metal_id, tx)
      count += 1
    }
    return count
  })

  reportUnstamped(source_id, polled && (await sources.stampTick(source_id)), written)
  return written
}

export async function updateSpotPrices(retryDelayMs: number = RETRY_BACKOFF_MS): Promise<number> {
  let written = 0
  for (const source of await sources.list(null)) {
    const fetchQuotes = clientFor(source.id)
    if (!source.enabled || !fetchQuotes) continue
    written += await pollSource(source.id, fetchQuotes, retryDelayMs)
  }
  stream.publish(await board())
  return written
}

export function watchBoard(listener: (board: string) => void): () => void {
  return stream.subscribe(listener)
}

export async function candlesFor(metal_id: string, query: SpotCandleQuery): Promise<SpotCandle[]> {
  rules.assertMetal(await spots.metal(metal_id), metal_id)
  const source_id = query.source ?? null
  if (source_id !== null) rules.assertSource(await sources.getOne(source_id), source_id)
  return await candles.list(metal_id, source_id, query.range)
}

export async function sparklines(): Promise<SpotSparkline[]> {
  return await candles.sparklines(SPARKLINE_POINTS)
}

export async function pruneHistory(): Promise<void> {
  await withTransaction(async (tx) => {
    await ticks.addPartitions(tx)
    await ticks.dropExpired(tx)
    await candles.prune(tx)
  })
}

export async function refresh(retryDelayMs: number = RETRY_BACKOFF_MS): Promise<SpotBoard> {
  await updateSpotPrices(retryDelayMs)
  return await board()
}

export async function listSources(): Promise<SpotSourceRead[]> {
  return await sources.list(PROVIDED_SOURCES)
}

export async function updateSource(id: string, patch: SpotSourcePatch): Promise<SpotSourceRead> {
  rules.assertSource(await sources.getOne(id), id)
  rules.assertDefaultMoves(patch)
  const written = await withTransaction(async (tx) => {
    const edited = await sources.update(id, patch, tx)
    return patch.is_default ? edited && (await sources.makeDefault(id, tx)) : edited
  })
  rules.assertSourceWritten(written, id)
  const updated = await sources.getOne(id)
  rules.assertSource(updated, id)
  return updated
}

export async function listActiveSources(): Promise<ActiveSpotSource[]> {
  return await activeSources.list()
}

export async function getMetal(metal_id: string): Promise<MetalSpot> {
  const metal = await spots.metal(metal_id)
  rules.assertMetal(metal, metal_id)
  return metal
}

export async function setMetalSource(
  metal_id: string,
  patch: ActiveSpotSourcePatch
): Promise<MetalSpot> {
  rules.assertMetal(await spots.metal(metal_id), metal_id)
  const source = patch.source_id === null ? undefined : await sources.getOne(patch.source_id)
  rules.assertSourceOrDefault(patch.source_id, source)

  await withTransaction(async (tx) =>
    patch.source_id === null
      ? await activeSources.clear(metal_id, tx)
      : await activeSources.set(metal_id, patch.source_id, tx)
  )
  return await getMetal(metal_id)
}

export async function metalActivity(metal_id: string, days: number): Promise<SpotActivity[]> {
  rules.assertMetal(await spots.metal(metal_id), metal_id)
  return await spots.activity(metal_id, days)
}

export async function listAdjustments(filter: SpotAdjustmentFilter): Promise<SpotAdjustmentRead[]> {
  return await adjustments.list(filter.status)
}

export async function setAdjustment(
  metal_id: string,
  source_id: string,
  patch: SpotAdjustmentPatch
): Promise<SpotAdjustmentRead> {
  rules.assertSource(await sources.getOne(source_id), source_id)
  const metal = await spots.metal(metal_id)
  rules.assertMetal(metal, metal_id)
  rules.assertFreezable(metal, patch)
  const existing = await adjustments.getOne(metal_id, source_id)
  rules.assertAdjustmentReason(existing !== undefined, patch)

  await withTransaction(async (tx) =>
    existing
      ? await adjustments.update(metal_id, source_id, patch, tx)
      : await adjustments.create(metal_id, source_id, patch, tx)
  )

  const row = await adjustments.getOne(metal_id, source_id)
  rules.assertAdjustment(row, metal_id, source_id)
  return row
}

export async function removeAdjustment(metal_id: string, source_id: string): Promise<void> {
  const removed = await withTransaction(
    async (tx) => await adjustments.remove(metal_id, source_id, tx)
  )
  rules.assertAdjustmentRemoved(removed, metal_id, source_id)
}

export async function cancelAdjustment(metal_id: string): Promise<void> {
  const cancelled = await withTransaction(async (tx) => await adjustments.cancel(metal_id, tx))
  rules.assertCancelled(cancelled, metal_id)
}

export async function freezeAll(body: SpotFreezeBody): Promise<SpotBoard> {
  rules.assertFreezeReason(body.reason)
  await withTransaction(async (tx) => await adjustments.freezeAll(body.reason, tx))
  return await board()
}

export async function listAdjustmentHistory(
  days: number,
  metal_id: string | null
): Promise<SpotAdjustmentChangeRead[]> {
  return await adjustmentHistory.list(days, metal_id)
}

export async function listLocks(filter: SpotLockFilter): Promise<SpotLockPage> {
  return await locks.page(filter)
}

export async function unlock(id: string): Promise<SpotLock> {
  const lock = await locks.getOne(id)
  rules.assertLock(lock, id)
  rules.assertLockActive(lock)
  await orderSpots.setSpots(lock.order_id, { lock: false })
  const released = await locks.getOne(id)
  rules.assertLock(released, id)
  return released
}

export async function getSettings(): Promise<SpotSettings> {
  return await settings.getOne()
}

export async function updateSettings(patch: SpotSettingsPatch): Promise<SpotSettings> {
  await withTransaction(async (tx) => await settings.update(patch, tx))
  return await getSettings()
}
