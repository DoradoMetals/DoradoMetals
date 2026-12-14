import { beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { MetalSpot, SpotAdjustmentRead, SpotSourceRead } from '@dorado/contracts'

import { crumbNav, link, page, trailOf } from '@/app/admin/tests/crumbs'

const media = vi.hoisted(() => ({ desktop: true }))

vi.mock('@dorado/components', async (original) => ({
  ...(await original<typeof import('@dorado/components')>()),
  useMediaUp: () => media.desktop,
}))
vi.mock('@dorado/client', async (original) => ({
  ...(await original<typeof import('@dorado/client')>()),
  useUserNames: () => ({ data: [] }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/admin/pricing/spots/Gold',
  redirect: vi.fn(),
}))
vi.mock('../[metal]/_components/HistoryChart', () => ({
  HistoryChart: () => <div data-testid="history-chart" />,
}))

const data = vi.hoisted(() => ({
  metal: undefined as unknown,
  adjustments: [] as unknown[],
}))

vi.mock('../_api', () => {
  const mutation = () => ({ mutate: vi.fn(), isPending: false, error: null })
  return {
    useLiveBoard: () => undefined,
    useMetal: () => ({ data: data.metal, isError: false }),
    useSources: () => ({ data: sources }),
    useHistory: () => ({ closes: [], domain: undefined, isLoading: false }),
    useLocks: () => ({ data: { items: [], total: 0, page_size: 8 } }),
    useAdjustments: () => ({ data: data.adjustments }),
    useActivity: () => ({ data: [] }),
    useSetMetalSource: mutation,
    useSetAdjustment: mutation,
    useCancelAdjustment: mutation,
    useRemoveAdjustment: mutation,
    useUnlockSpotLock: mutation,
  }
})

const sources = [
  {
    id: 'nfusion',
    name: 'nFusion',
    enabled: true,
    sort_order: 1,
    last_tick_at: '2026-12-13T23:10:00Z',
    last_attempt_at: '2026-12-13T23:10:00Z',
  },
] as unknown as SpotSourceRead[]

const metalOf = (extra: Partial<MetalSpot> & { active_locks?: number } = {}): MetalSpot =>
  ({
    id: 'Gold',
    metal_id: 'Gold',
    bid: 2411.2,
    ask: 2412.8,
    last_bid: 2411.2,
    last_ask: 2412.8,
    feed_bid: 2411.2,
    feed_ask: 2412.8,
    percent_change: 0.76,
    dollar_change: 18.4,
    bid_dollar_change: 18.4,
    bid_percent_change: 0.76,
    ask_dollar_change: 18.6,
    ask_percent_change: 0.77,
    updated_at: new Date(Date.now() - 14_000).toISOString(),
    last_tick_at: new Date(Date.now() - 14_000).toISOString(),
    state: 'live',
    direction: 'up',
    market_open: true,
    next_market_open: null,
    source_id: 'nfusion',
    follows_default: true,
    mode: null,
    adjustment: null,
    ranges: [],
    active_locks: 12,
    ...extra,
  }) as unknown as MetalSpot

const adjustmentOf = (extra: Partial<SpotAdjustmentRead>): SpotAdjustmentRead => ({
  metal_id: 'Gold',
  source_id: 'nfusion',
  bid_amount: -1,
  ask_amount: 1,
  unit: 'percent',
  reason: 'moved',
  expires_at: null,
  expires_at_market_open: true,
  created_at: '2026-12-12T10:00:00Z',
  updated_at: '2026-12-12T10:00:00Z',
  created_by: 'x',
  updated_by: 'x',
  created_by_id: null,
  updated_by_id: null,
  mode: 'adjust',
  frozen_bid: null,
  frozen_ask: null,
  scope: 'Active',
  expires_at_resolved: null,
  expired: false,
  ...extra,
})

const { MetalScreen } = await import('../[metal]/_components')

beforeEach(() => {
  media.desktop = true
  data.metal = metalOf()
  data.adjustments = []
})

describe('the metal screen header', () => {
  test('the breadcrumb reads Admin, Pricing, Spots, then the metal with no link', () => {
    render(<MetalScreen metalId="Gold" />)
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Admin', '/admin'],
      ['Pricing', '/admin/pricing'],
      ['Spots', '/admin/pricing/spots'],
    ])
    expect(nav.textContent).toContain('Gold')
    expect(within(nav).queryByRole('link', { name: 'Gold' })).toBeNull()
  })

  // Ruling 176, item 19: Figma draws it first in the mobile Entity Header (328:4415, Breadcrumb
  // I328:4430;1128:4196): Admin > Pricing > Spots > Gold.
  test('on mobile the breadcrumb stays, first in the card, with the same crumbs', () => {
    media.desktop = false
    render(<MetalScreen metalId="Gold" />)
    const nav = crumbNav()
    expect(nav.parentElement?.getAttribute('data-layout')).toBe('mobile')
    expect(nav.parentElement?.firstElementChild).toBe(nav)
    expect(trailOf(nav)).toEqual([
      link('Admin', '/admin'),
      link('Pricing', '/admin/pricing'),
      link('Spots', '/admin/pricing/spots'),
      page('Gold'),
    ])
  })

  test('the reference line is the source and "last updated", with no Source prefix or "last tick"', () => {
    render(<MetalScreen metalId="Gold" />)
    const line = screen.getByText(/last updated 1\ds ago/).closest('p') as HTMLElement
    expect(line.textContent).toMatch(/^nFusion\s*·\s*last updated 1\ds ago$/)
    expect(screen.queryByText(/Source nFusion/)).toBeNull()
    expect(screen.queryByText(/last tick \d/)).toBeNull()
  })

  test('the line under it counts the active locks, singular for one', () => {
    const { unmount } = render(<MetalScreen metalId="Gold" />)
    expect(screen.getByText('12 active locks')).toBeTruthy()
    unmount()
    data.metal = metalOf({ active_locks: 1 } as Partial<MetalSpot>)
    render(<MetalScreen metalId="Gold" />)
    expect(screen.getByText('1 active lock')).toBeTruthy()
    expect(screen.queryByText('1 active locks')).toBeNull()
  })

  test('desktop carries Bid, Spot and Velocity: the bid, the ask and the change', () => {
    render(<MetalScreen metalId="Gold" />)
    expect(screen.getByText('Bid')).toBeTruthy()
    expect(screen.getByText('Bid').closest('[data-state]'), 'Bid is in an accordion').toBeNull()
    expect(screen.getByText('Spot')).toBeTruthy()
    expect(screen.getByText('Velocity')).toBeTruthy()
    expect(screen.getByText('$2,411.20').closest('.stat-xs'), 'Bid is not Stat-xs').toBeTruthy()
    expect(screen.getByText('$2,412.80').closest('.stat-xs'), 'Spot is not Stat-xs').toBeTruthy()
    expect(screen.getByText(/\+\$18\.40 \(0\.76%\)/)).toBeTruthy()
  })

  test('mobile carries Bid and Ask, each with its change', () => {
    media.desktop = false
    render(<MetalScreen metalId="Gold" />)
    expect(screen.getByText('Bid')).toBeTruthy()
    expect(screen.getByText('Ask')).toBeTruthy()
    expect(screen.getByText('Bid').closest('[data-state]'), 'Bid is in an accordion').toBeNull()
    expect(screen.queryByText('Velocity')).toBeNull()
    expect(screen.getByText('$2,411.20').closest('.stat-sm'), 'Bid is not Stat-sm').toBeTruthy()
    expect(screen.getByText('$2,412.80').closest('.stat-sm'), 'Ask is not Stat-sm').toBeTruthy()
    expect(screen.getByText(/\+\$18\.40 \(0\.76%\)/)).toBeTruthy()
    expect(screen.getByText(/\+\$18\.60 \(0\.77%\)/)).toBeTruthy()
  })
})

describe('the metal screen sections', () => {
  test('there is no Spot accordion any more', () => {
    render(<MetalScreen metalId="Gold" />)
    expect(screen.queryByRole('button', { name: /^Spot/ })).toBeNull()
  })

  test('the Source section has no Using row; Last tick and Last attempt stay', () => {
    render(<MetalScreen metalId="Gold" />)
    expect(screen.queryByText('Using')).toBeNull()
    expect(screen.getByText('Last tick')).toBeTruthy()
    expect(screen.getByText('Last attempt')).toBeTruthy()
  })

  test('there is no left-column Adjustments accordion', () => {
    data.adjustments = [adjustmentOf({})]
    render(<MetalScreen metalId="Gold" />)
    expect(screen.queryByRole('button', { name: /^Adjustments/ })).toBeNull()
    expect(screen.queryByText('1 active')).toBeNull()
  })

  test('the Adjustment card ends with a History of this metal, without the metal name', () => {
    data.adjustments = [
      adjustmentOf({ reason: 'live one' }),
      adjustmentOf({
        source_id: 'other',
        expired: true,
        bid_amount: -2,
        ask_amount: -2,
        expires_at_resolved: '2026-12-12T23:00:00Z',
      }),
      adjustmentOf({ metal_id: 'Silver' }),
    ]
    render(<MetalScreen metalId="Gold" />)
    const card = screen.getByRole('region', { name: /^Adjustment(?!s)/ })
    const label = within(card).getByText('History')
    const history = label.parentElement as HTMLElement
    const save = within(card).getByRole('button', { name: 'Save adjustment' })
    expect(
      save.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING,
      'History is not after the adjustment form'
    ).toBeTruthy()
    expect(history.contains(save), 'History is not a block of its own').toBe(false)
    expect(within(history).getAllByText('Active')).toHaveLength(1)
    expect(within(history).getAllByText('Expired')).toHaveLength(1)
    expect(within(history).getAllByRole('button', { name: 'Remove' })).toHaveLength(1)
    expect(within(history).queryByText('Gold')).toBeNull()
    expect(within(history).queryByText('Silver')).toBeNull()
  })

  test('with no adjustments the History says so', () => {
    render(<MetalScreen metalId="Gold" />)
    const card = screen.getByRole('region', { name: /^Adjustment(?!s)/ })
    const history = within(card).getByText('History').parentElement as HTMLElement
    expect(within(history).getByText('No adjustments yet')).toBeTruthy()
  })
})
