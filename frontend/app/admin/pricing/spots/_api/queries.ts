'use client'

import {
  useMetalActivity,
  useMetalSpot,
  useSpotAdjustments,
  useSpotBoard,
  useSpotCandles,
  useSpotLocks,
  useSpotSources,
  useSpotSparklines,
  useSpotStream,
} from '@dorado/client'
import type {
  SpotCandleRange,
  SpotCandleSpan,
  SpotLockStatusFilter,
  SpotSourceRead,
  SpotSparklinePoint,
} from '@dorado/contracts'

import { rangeWindow } from '../_lib'

export { useSpotStream as useLiveBoard }

export const useBoard = () => useSpotBoard()

export const useAdjustments = () => useSpotAdjustments('all')

export function useSources() {
  const query = useSpotSources()
  const sources: SpotSourceRead[] | undefined = query.data
    ? [...query.data].sort((a, b) => a.sort_order - b.sort_order)
    : undefined
  return { ...query, data: sources }
}

export function useLocks(filters: {
  metal: string | null
  status: SpotLockStatusFilter
  q: string | null
  page: number
}) {
  return useSpotLocks(filters)
}

const NO_POINTS: SpotSparklinePoint[] = []

export function useSparkline(metalId: string): SpotSparklinePoint[] {
  const lines = useSpotSparklines().data
  return lines?.find((line) => line.metal_id === metalId)?.points ?? NO_POINTS
}

export function useHistory(metalId: string, range: SpotCandleRange, spans: SpotCandleSpan[]) {
  const query = useSpotCandles(metalId, range)
  const candles = query.data ?? []
  return {
    closes: candles.map((candle) => candle.close),
    domain: rangeWindow(
      range,
      spans.find((span) => span.range === range),
      candles.map((candle) => candle.bucket_start)
    ),
    isLoading: query.isLoading,
  }
}

export const useMetal = (metalId: string) => useMetalSpot(metalId)

export const useActivity = (metalId: string) => useMetalActivity(metalId, 7)
