import { beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { MetalSpot, SpotAdjustmentRead, SpotSourceRead } from '@dorado/contracts'

import { crumbNav, link, page, precedes, trailOf } from '@/app/admin/tests/crumbs'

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

const tokensOf = (el: Element) => el.className.split(' ')

// The Quote part, found from its two labels: Bid and Ask are its two children, in that order.
const quoteOf = () => {
  const bidLabel = screen.queryByText('Bid')
  const askLabel = screen.queryByText('Ask')
  expect(bidLabel, 'the Quote has no Bid label').toBeTruthy()
  expect(askLabel, 'the Quote has no Ask label').toBeTruthy()
  const bid = bidLabel!.parentElement as HTMLElement
  const ask = askLabel!.parentElement as HTMLElement
  return { bid, ask, root: bid.parentElement as HTMLElement }
}

// What a price element shows. NumberFlow keeps its text in a span beside a style tag, so its
// textContent is not the figure; a plain dash is read straight.
const shown = (el: Element) =>
  el.tagName.toLowerCase() === 'number-flow-react'
    ? (el.querySelector(':scope > span')?.textContent ?? '')
    : (el.textContent ?? '')

// Quote 440:5659 is FIXED at 304 px, bound to breakpoint/xs (19rem). Any spelling of that width.
const QUOTE_WIDTH = ['w-76', 'w-(--breakpoint-xs)', 'w-[19rem]', 'w-[304px]']

// Figma 440:5662 draws the figure as Amount Tag=Stat-sm in text/default, and the Quote draws the label
// in text/subtle (Micro/Regular). A figure, or the dash that stands in for it, must carry no muted,
// subtle or placeholder colour: no class of that family and no data-emphasis of subtle/subtlest.
const MUTED_COLOUR = /^(text-(muted|subtle|placeholder|secondary|tertiary|disabled)|opacity-)/
const mutedColour = (el: Element) => [
  ...tokensOf(el).filter((token) => MUTED_COLOUR.test(token)),
  ...((el.getAttribute('data-emphasis') ?? '').startsWith('subtle')
    ? ['data-emphasis=subtle']
    : []),
]

const statOf = (el: Element) => tokensOf(el).filter((token) => /^stat(-|$)/.test(token))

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

  test('the identity reads eyebrow with the Up badge, the title, the reference, then the lock count (306:3516)', () => {
    render(<MetalScreen metalId="Gold" />)
    const eyebrow = screen.getByText('SPOT METAL')
    const badge = screen.getByText('Up')
    const title = screen.getByRole('heading', { level: 2, name: 'Gold' })
    const reference = screen.getByText(/last updated 1\ds ago/).closest('p') as HTMLElement
    const locks = screen.getByText('12 active locks')
    expect(eyebrow.getAttribute('data-emphasis')).toBe('subtle')
    expect(eyebrow.className.split(' ')).toContain('eyebrow')
    expect(eyebrow.parentElement).toBe(badge.parentElement)
    expect(precedes(eyebrow, badge)).toBe(true)
    expect(precedes(badge, title)).toBe(true)
    expect(precedes(title, reference)).toBe(true)
    expect(precedes(reference, locks)).toBe(true)
    // Badge Intent=Success, Variant=Soft (421:33).
    expect(badge.className.split(' ')).toEqual(
      expect.arrayContaining(['bg-success-soft', 'text-success'])
    )
    // Reference 306:3516;848:15 is a Library Text instance (22:2663, Tag=Small, style Small/Regular
    // 1:136, 13/19.5), the same as the Library Entity Header's own Reference (848:15). Code follows it.
    expect(reference.className.split(' ')).toContain('text-small')
    expect(reference.getAttribute('data-emphasis')).toBe('subtle')
    expect(locks.getAttribute('data-emphasis')).toBe('subtle')
    // The meta line is the Library Entity Header's Meta (848:17, Small/Regular 13 px). The Pricing file
    // overrides its Tag to Micro (12 px) on I306:3516;848:17; that is a Figma fix, not a code change.
    expect(locks.className.split(' ')).toContain('text-small')
  })

  test('desktop: the breadcrumb is first in the right column, the Quote under it, the column is the last half of the row (306:3516)', () => {
    render(<MetalScreen metalId="Gold" />)
    const nav = crumbNav()
    const { root } = quoteOf()
    const column = nav.parentElement as HTMLElement
    const row = column.parentElement as HTMLElement
    expect(column.children).toHaveLength(2)
    expect(column.children[0]).toBe(nav)
    expect(column.children[1]).toBe(root)
    expect(row.lastElementChild).toBe(column)
    expect(row.firstElementChild?.textContent).toContain('Gold')
    expect(row.firstElementChild?.contains(root)).toBe(false)
    // Library Entity Header 848:3: the right half is as tall as the row, breadcrumb on the top edge,
    // the Quote on the bottom edge, both on the right edge.
    expect(row.className).not.toMatch(/\bitems-(start|center|end|baseline)\b/)
    expect(tokensOf(column)).toEqual(expect.arrayContaining(['justify-between', 'items-end']))
  })

  test.each([
    ['desktop 440:5659', true],
    ['mobile 421:1439', false],
  ])(
    'Quote %s: one row at gap-md, Bid and Ask each a flex-1 gap-3xs column, Ask on the right',
    (_name, desktop) => {
      media.desktop = desktop
      render(<MetalScreen metalId="Gold" />)
      const { bid, ask, root } = quoteOf()
      expect(tokensOf(root)).toEqual(expect.arrayContaining(['flex', 'gap-md']))
      expect(tokensOf(root)).not.toContain('flex-col')
      expect(root.children).toHaveLength(2)
      expect(root.children[0]).toBe(bid)
      expect(root.children[1]).toBe(ask)
      for (const side of [bid, ask]) {
        expect(tokensOf(side)).toEqual(
          expect.arrayContaining(['flex', 'flex-1', 'flex-col', 'gap-3xs'])
        )
      }
      expect(tokensOf(bid)).not.toContain('items-end')
      expect(tokensOf(ask)).toContain('items-end')
      // Desktop is FIXED at 304 px (breakpoint/xs); mobile fills the row under the hairline.
      expect(
        tokensOf(root).some((token) => QUOTE_WIDTH.includes(token)),
        `Quote width classes on ${_name}: ${root.className}`
      ).toBe(desktop)
    }
  )

  test.each([
    ['desktop', true],
    ['mobile', false],
  ])(
    '%s Quote (421:1452): each side is a Micro subtle label, a Stat-sm figure, a Small/Medium change, in that order',
    (_name, desktop) => {
      media.desktop = desktop
      render(<MetalScreen metalId="Gold" />)
      const { bid, ask } = quoteOf()
      const sides = [
        [bid, 'Bid', '$2,411.20', '+$18.40 (0.76%)'],
        [ask, 'Ask', '$2,412.80', '+$18.60 (0.77%)'],
      ] as const
      for (const [side, label, price, change] of sides) {
        expect(side.children).toHaveLength(3)
        const [name, figure, move] = Array.from(side.children) as HTMLElement[]
        expect(name.textContent).toBe(label)
        expect(tokensOf(name)).toContain('micro')
        // Micro/Regular (421:1452 "Label"), not Micro/Medium.
        expect(tokensOf(name), `${label} label is not Regular`).not.toContain('font-medium')
        expect(name.className).not.toMatch(/\bfont-(medium|semibold|bold)\b/)
        expect(name.getAttribute('data-emphasis')).toBe('subtle')
        expect(shown(figure)).toBe(price)
        expect(tokensOf(figure), `${label} is not Stat-sm`).toContain('stat-sm')
        expect(tokensOf(figure), `${label} is still Stat-xs`).not.toContain('stat-xs')
        expect(mutedColour(figure), `${label} figure is not text/default`).toEqual([])
        expect(move.textContent).toBe(change)
        expect(tokensOf(move)).toEqual(expect.arrayContaining(['text-small', 'font-medium']))
      }
    }
  )

  test.each([
    ['desktop', true],
    ['mobile', false],
  ])(
    '%s Quote has Bid and Ask only: no Spot, no Velocity, one change under each price',
    (_name, desktop) => {
      media.desktop = desktop
      render(<MetalScreen metalId="Gold" />)
      expect(screen.queryByText('Spot')).toBeNull()
      expect(screen.queryByText('Velocity')).toBeNull()
      expect(screen.getAllByText(/^[+-]\$\d/)).toHaveLength(2)
      expect(screen.getByText('Bid').closest('[data-state]'), 'Bid is in an accordion').toBeNull()
    }
  )

  test.each([
    ['desktop', true],
    ['mobile', false],
  ])('%s: an up change is green on Bid and on Ask, never red', (_name, desktop) => {
    media.desktop = desktop
    render(<MetalScreen metalId="Gold" />)
    const { bid, ask } = quoteOf()
    for (const [side, change] of [
      [bid, '+$18.40 (0.76%)'],
      [ask, '+$18.60 (0.77%)'],
    ] as const) {
      const up = side.children[2] as HTMLElement
      expect(up.textContent).toBe(change)
      expect(tokensOf(up), `${change} has no success tone`).toContain('text-success')
      expect(tokensOf(up)).not.toContain('text-destructive')
    }
  })

  test('the change takes the tone of its own sign: up green, down red, flat none', () => {
    data.metal = metalOf({
      bid_dollar_change: -2.5,
      bid_percent_change: -0.1,
      ask_dollar_change: 0,
      ask_percent_change: 0,
    })
    render(<MetalScreen metalId="Gold" />)
    const { bid, ask } = quoteOf()
    const down = bid.children[2] as HTMLElement
    const flat = ask.children[2] as HTMLElement
    expect(down.textContent).toBe('-$2.50 (0.10%)')
    expect(tokensOf(down)).toContain('text-destructive')
    expect(tokensOf(down)).not.toContain('text-success')
    expect(tokensOf(flat)).not.toContain('text-success')
    expect(tokensOf(flat)).not.toContain('text-destructive')
  })

  test('mobile (328:4430): breadcrumb, identity, hairline, then the Quote filling the row', () => {
    media.desktop = false
    render(<MetalScreen metalId="Gold" />)
    const nav = crumbNav()
    const section = nav.parentElement as HTMLElement
    const hairline = section.querySelector(':scope > [role="none"]') as HTMLElement
    const { bid, ask, root } = quoteOf()
    expect(section.getAttribute('data-layout')).toBe('mobile')
    expect(hairline, 'the mobile card has no hairline').toBeTruthy()
    expect(section.firstElementChild).toBe(nav)
    expect(precedes(nav, screen.getByText('SPOT METAL'))).toBe(true)
    expect(
      precedes(screen.getByText('SPOT METAL'), screen.getByRole('heading', { name: 'Gold' }))
    ).toBe(true)
    expect(precedes(screen.getByText('12 active locks'), hairline)).toBe(true)
    expect(precedes(hairline, bid)).toBe(true)
    expect(precedes(bid, ask)).toBe(true)
    expect(root.parentElement).toBe(section.lastElementChild)
  })

  // The design draws no state other than a live metal that is up (Badge Success Soft, both prices,
  // both changes). The states below are what the code header already does; they keep working.
  // NOT DRAWN in 306:3516 / 328:4430 / Quote 421:1452: Down, Stale, Frozen and no-badge (flat) eyebrow
  // states; a missing bid or ask; a missing change; the loading placeholder; the unknown-metal error.
  test('stale and flat: the badge beside the eyebrow follows the state, and a flat metal has none', () => {
    data.metal = metalOf({ state: 'stale' } as Partial<MetalSpot>)
    const { unmount } = render(<MetalScreen metalId="Gold" />)
    const stale = screen.getByText('Stale')
    expect(stale.parentElement).toBe(screen.getByText('SPOT METAL').parentElement)
    expect(stale.className.split(' ')).toEqual(
      expect.arrayContaining(['bg-warning-soft', 'text-warning'])
    )
    expect(screen.queryByText('Up')).toBeNull()
    unmount()
    data.metal = metalOf({ direction: 'flat' } as Partial<MetalSpot>)
    render(<MetalScreen metalId="Gold" />)
    expect(screen.queryByText('Up')).toBeNull()
    expect(screen.queryByText('Down')).toBeNull()
    expect(screen.getByText('SPOT METAL')).toBeTruthy()
  })

  test('loading: no header, no breadcrumb and no price yet', () => {
    data.metal = undefined
    render(<MetalScreen metalId="Gold" />)
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.queryByText('Bid')).toBeNull()
  })

  // Review difference 5. A missing price draws a dash in the place of the figure, and the dash takes
  // the figure's own text style. In the Quote both layouts draw the figure as Amount Tag=Stat-sm
  // (440:5662, 421:1442), so the dash is Stat-sm too; code had Stat-xs figures and a Stat-sm dash on
  // desktop. Not drawn in Figma: the missing-price state itself, so only the rule is pinned.
  test.each([
    ['desktop', true],
    ['mobile', false],
  ])(
    '%s: a missing price is a dash in the same stat style as the real figure beside it',
    (_name, desktop) => {
      media.desktop = desktop
      data.metal = metalOf({
        bid: null,
        bid_dollar_change: null,
        bid_percent_change: null,
      } as Partial<MetalSpot>)
      render(<MetalScreen metalId="Gold" />)
      const { bid, ask } = quoteOf()
      const dash = bid.children[1] as HTMLElement
      const figure = ask.children[1] as HTMLElement
      expect(shown(dash)).toBe('—')
      expect(shown(figure)).toBe('$2,412.80')
      expect(statOf(dash)).toEqual(['stat-sm'])
      expect(statOf(figure)).toEqual(statOf(dash))
      expect(mutedColour(dash), 'the dash is muted').toEqual([])
      expect(mutedColour(figure)).toEqual([])
      expect(bid.children[2].textContent).toBe('—')
      expect(tokensOf(bid.children[2] as HTMLElement)).not.toContain('text-success')
    }
  )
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
