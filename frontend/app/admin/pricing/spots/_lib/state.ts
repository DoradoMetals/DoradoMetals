import type {
  SpotCandleRange,
  SpotCandleSpan,
  SpotSourceHealth,
  SpotTicker,
} from '@dorado/contracts'

export type SpotBadge = { label: string; intent: 'success' | 'danger' | 'warning' | 'info' }

export function spotBadge(spot: Pick<SpotTicker, 'state' | 'direction'>): SpotBadge | null {
  if (spot.state === 'stale') return { label: 'Stale', intent: 'warning' }
  if (spot.state === 'frozen') return { label: 'Frozen', intent: 'info' }
  if (spot.direction === 'up') return { label: 'Up', intent: 'success' }
  if (spot.direction === 'down') return { label: 'Down', intent: 'danger' }
  return null
}

export const changeTone = (value: number | null | undefined): string | undefined => {
  if (value == null || value === 0) return undefined
  return value > 0 ? 'text-success' : 'text-destructive'
}

export type SourceHealthBadge = {
  label: SpotSourceHealth
  intent: 'success' | 'warning' | 'danger' | 'neutral'
}

const HEALTH_INTENT = {
  Live: 'success',
  Degraded: 'warning',
  Down: 'danger',
  Off: 'neutral',
} as const

export const sourceHealthBadge = (health: SpotSourceHealth): SourceHealthBadge => ({
  label: health,
  intent: HEALTH_INTENT[health],
})

export const disabledRanges = (spans: SpotCandleSpan[]): SpotCandleRange[] =>
  spans.filter((span) => !span.has_data).map((span) => span.range)

export function availableRange(spans: SpotCandleSpan[], chosen: SpotCandleRange): SpotCandleRange {
  if (spans.length === 0 || spans.some((span) => span.range === chosen && span.has_data)) {
    return chosen
  }
  return spans.find((span) => span.has_data)?.range ?? chosen
}
