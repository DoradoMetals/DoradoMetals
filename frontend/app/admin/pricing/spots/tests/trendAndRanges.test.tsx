import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { SpotCandleSpan, SpotSourceRead, SpotTicker } from '@dorado/contracts'

vi.mock('@dorado/components', async (original) => ({
  ...(await original<typeof import('@dorado/components')>()),
  Sparkline: (props: { data: number[]; domain?: { x: number[]; min: number; max: number } }) => (
    <div
      data-testid="sparkline"
      data-points={JSON.stringify(props.data)}
      data-x={JSON.stringify(props.domain?.x)}
      data-span={JSON.stringify([props.domain?.min, props.domain?.max])}
    />
  ),
}))

import { SourcesPanel, SpotCard } from '../_components'
import { HistoryChart } from '../[metal]/_components'
import { activityTitle } from '../[metal]/_lib'
import {
  availableRange,
  sourceMeta,
  disabledRanges,
  formatChartStamp,
  rangeWindow,
  sourceHealthBadge,
  sparklineSeries,
} from '../_lib'

const spot: SpotTicker = {
  id: 'Gold',
  bid: 2000,
  ask: 2010,
  last_bid: 2000,
  last_ask: 2010,
  percent_change: 0.1,
  dollar_change: 2,
  bid_dollar_change: 2,
  bid_percent_change: 0.1,
  ask_dollar_change: 2,
  ask_percent_change: 0.1,
  updated_at: '2026-12-12T15:00:00Z',
  last_tick_at: '2026-12-12T15:00:00Z',
  state: 'live',
  direction: 'up',
}

const spans: SpotCandleSpan[] = [
  {
    range: '1D',
    has_data: true,
    first_at: '2026-12-11T15:00:00Z',
    last_at: '2026-12-12T14:59:00Z',
  },
  {
    range: '1W',
    has_data: true,
    first_at: '2026-12-10T00:00:00Z',
    last_at: '2026-12-12T14:00:00Z',
  },
  { range: '1M', has_data: false, first_at: null, last_at: null },
  { range: '1Y', has_data: false, first_at: null, last_at: null },
]

describe('the spot card trend line', () => {
  test('the card hands the API points to the Sparkline as they came', () => {
    render(
      <SpotCard
        spot={spot}
        sparkline={[
          { bucket_start: '2026-12-12T13:00:00Z', close: 1990 },
          { bucket_start: '2026-12-12T13:30:00Z', close: 1995.5 },
          { bucket_start: '2026-12-12T14:00:00Z', close: 2000 },
        ]}
        footer="now"
        href="/admin/pricing/spots/Gold"
      />
    )
    const line = screen.getByTestId('sparkline')
    expect(JSON.parse(line.dataset.points ?? '')).toEqual([1990, 1995.5, 2000])
    expect(line.dataset.x).toBeUndefined()
    expect(line.dataset.span).toBe(JSON.stringify([null, null]))
  })

  test('sparklineSeries returns the closes in order and nothing else', () => {
    const series = sparklineSeries([
      { bucket_start: '2026-12-11T21:00:00Z', close: 5 },
      { bucket_start: '2026-12-13T23:10:00Z', close: 7.5 },
    ])
    expect(series).toEqual([5, 7.5])
    expect(sparklineSeries([])).toEqual([])
  })

  test('a 24-point series still renders the sparkline, evenly spaced by index', () => {
    const points = Array.from({ length: 24 }, (_, i) => ({
      bucket_start: new Date(Date.parse('2026-12-13T23:00:00Z') + i * 60000).toISOString(),
      close: 2000 + i,
    }))
    render(
      <SpotCard spot={spot} sparkline={points} footer="now" href="/admin/pricing/spots/Gold" />
    )
    const line = screen.getByTestId('sparkline')
    expect(JSON.parse(line.dataset.points ?? '')).toHaveLength(24)
    expect(line.dataset.x).toBeUndefined()
  })
})

describe('the source health badge', () => {
  test('each health reads its own badge', () => {
    expect(sourceHealthBadge('Live')).toEqual({ label: 'Live', intent: 'success' })
    expect(sourceHealthBadge('Degraded')).toEqual({ label: 'Degraded', intent: 'warning' })
    expect(sourceHealthBadge('Down')).toEqual({ label: 'Down', intent: 'danger' })
    expect(sourceHealthBadge('Off')).toEqual({ label: 'Off', intent: 'neutral' })
  })

  test('the Sources card shows the health the API computed', () => {
    const source = (id: string, health: SpotSourceRead['health']): SpotSourceRead => ({
      id,
      name: id,
      enabled: health !== 'Off',
      is_default: false,
      sort_order: 0,
      last_tick_at: null,
      last_attempt_at: null,
      last_error: null,
      failed_polls: 0,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      created_by: 'system',
      updated_by: 'system',
      created_by_id: null,
      updated_by_id: null,
      status: 'Live',
      health,
      metal_ids: [],
    })
    render(
      <SourcesPanel
        sources={[
          source('a', 'Live'),
          source('b', 'Degraded'),
          source('c', 'Down'),
          source('d', 'Off'),
        ]}
        now={Date.parse('2026-12-12T15:00:00Z')}
        onToggle={() => {}}
        onReorder={() => {}}
      />
    )
    for (const label of ['Live', 'Degraded', 'Down', 'Off']) {
      expect(screen.getByText(label)).toBeTruthy()
    }
  })
})

describe('the source meta line', () => {
  const base = {
    last_tick_at: '2026-12-12T18:04:00Z',
    last_attempt_at: '2026-12-12T18:58:00Z',
    failed_polls: 0,
  }
  const now = Date.parse('2026-12-12T19:00:00Z')
  test('each health says when and why', () => {
    expect(sourceMeta({ ...base, health: 'Live', last_tick_at: '2026-12-12T18:59:46Z' }, now)).toBe(
      '14s ago'
    )
    expect(sourceMeta({ ...base, health: 'Degraded', failed_polls: 1 }, now)).toBe(
      'Last poll failed 2m ago · retrying'
    )
    expect(sourceMeta({ ...base, health: 'Down', failed_polls: 3 }, now, 'America/Chicago')).toBe(
      '3 polls failed · last good tick 12:04 PM'
    )
    expect(
      sourceMeta({ ...base, health: 'Down', failed_polls: 0, last_tick_at: null }, now)
    ).toBeNull()
    expect(sourceMeta({ ...base, health: 'Off' }, now)).toBe('Turned off')
  })
})

describe('the chart ranges', () => {
  test('a range with no data is disabled and the chosen range falls to one with data', () => {
    expect(disabledRanges(spans)).toEqual(['1M', '1Y'])
    expect(availableRange(spans, '1Y')).toBe('1D')
    expect(availableRange(spans, '1W')).toBe('1W')
    expect(availableRange([], '1Y')).toBe('1Y')
  })

  test('the chips draw disabled where the API says there is no data', () => {
    render(
      <HistoryChart
        metalId="Gold"
        range="1D"
        ranges={spans}
        closes={[1, 2]}
        domain={rangeWindow('1D', spans[0], [spans[0].first_at ?? '', spans[0].last_at ?? ''])}
        onRangeChange={() => {}}
      />
    )
    const chip = (name: string) => screen.getByRole('radio', { name }) as HTMLButtonElement
    expect(chip('1D').disabled).toBe(false)
    expect(chip('1W').disabled).toBe(false)
    expect(chip('1M').disabled).toBe(true)
    expect(chip('1Y').disabled).toBe(true)
  })

  test("the x domain is the data's span, not now minus the range", () => {
    const domain = rangeWindow('1W', spans[1], ['2026-12-10T00:00:00Z', '2026-12-12T14:00:00Z'])
    expect(domain.min).toBe(Date.parse('2026-12-10T00:00:00Z'))
    expect(domain.max).toBe(Date.parse('2026-12-12T14:00:00Z'))
  })
})

describe('the chart tooltip label', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('reads the business date and time whatever the viewer zone, never a raw epoch', () => {
    const resolved = Intl.DateTimeFormat.prototype.resolvedOptions
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
      this: Intl.DateTimeFormat
    ) {
      return { ...resolved.call(this), timeZone: 'Asia/Tokyo' }
    })
    const year = new Date().getUTCFullYear()
    const at = Date.parse(`${year}-04-08T21:07:00Z`)
    expect(formatChartStamp(at)).toBe('Apr 8 · 4:07 PM')
    const past = Date.parse(`${year - 1}-12-10T18:00:00Z`)
    expect(formatChartStamp(past)).toBe(`Dec 10, ${year - 1} · 12:00 PM`)
    expect(formatChartStamp(at)).not.toMatch(/^\d+$/)
  })
})

describe('the activity feed', () => {
  test('a rate change reads as an admin action', () => {
    expect(
      activityTitle(
        {
          id: '00000000-0000-4000-8000-000000000001',
          kind: 'rate',
          event: 'rate changed',
          at: '2026-12-12T15:00:00Z',
          actor_id: null,
          order_id: null,
          reference: null,
          source_id: null,
          field: 'scrap_pct',
          old_value: '0.9',
          new_value: '0.92',
          bid: null,
          ask: null,
          detail: null,
        },
        []
      )
    ).toBe('Rate changed: scrap 0.9 to 0.92')
  })
})
