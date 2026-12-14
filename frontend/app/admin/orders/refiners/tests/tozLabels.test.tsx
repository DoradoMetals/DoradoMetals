import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { RefiningFineOz, RefiningPricing, SettlementParse } from '@dorado/contracts'

import {
  MatchLinesDrawer,
  RefinerCharges,
  RefinerOrderScreen,
  RefinerSettlement,
  RefinerTotals,
} from '../_components'
import { ORDER, action, desktop, lot, order, pricing, routesFor, stubApi } from './fixtures'

// The screen reads the role from the session; these tests draw the owner's.
vi.mock('@/shared/hooks/auth/queries', () => ({
  useGetSession: () => ({
    user: { id: '00000000-0000-4000-8000-0000000000a6', role: 'owner' },
    session: null,
    error: null,
    isPending: false,
    retry: vi.fn(),
  }),
  useSignOut: () => ({ mutate: vi.fn(), isPending: false }),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/admin/orders/refiners/${ORDER}`,
  useSearchParams: () => new URLSearchParams(),
}))

beforeEach(() => desktop(true))

afterEach(() => {
  vi.unstubAllGlobals()
})

// These tests prove that the refiner screens print no troy ounce as "oz", and
// that a product name with "oz" in it comes out as the catalog spells it.
//
// A figure is a number the screen prints with a unit: "4.241 oz gold". A
// product name is catalog data: "1 oz Gold American Eagle". Both hold a digit,
// a space and "oz", so a pattern alone cannot tell them apart. The test lists
// the product names it put into the rows, and takes each one out of the text
// before it looks for a figure. Then it asserts that the name is still on the
// screen, so the strip cannot hide a name that was changed.
const PRODUCT_NAMES = ['1 oz Gold American Eagle', '10 oz Silver Bar']

// This is the same scan as `api/src/shared/testing/toz-scan.ts`. Keep the two in
// step. It reports a figure followed by "oz" or "t oz" in any letter case, with
// one space, many spaces or a no-break space; a figure followed by a slash and
// "oz"; and "per oz" or "per troy oz". "toz" is never reported: a "t" with no
// white space after it is not the "t oz" form. A figure and its unit in two
// separate elements are not seen by one text; the rendered tests hold that case.
const FIGURE_OZ = /\d\s*(?:t\s+)?oz\b/i
const SLASH_OZ = /\d\s*\/\s*(?:t\s+)?oz\b/i
const PER_OZ = /\bper\s+(?:troy\s+)?oz\b/i

const withoutNames = (text: string): string =>
  PRODUCT_NAMES.reduce((rest, name) => rest.split(name).join(''), text)

const ozFindings = (texts: string[]): string[] =>
  texts
    .map(withoutNames)
    .filter((text) => FIGURE_OZ.test(text) || SLASH_OZ.test(text) || PER_OZ.test(text))

// Every text node and every label attribute in the document, one entry each.
// Text nodes stay apart, so "4.5 oz" followed by "Choose a lot" cannot join
// into one word and hide the unit.
function screenTexts(): string[] {
  const out: string[] = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim()
    if (text) out.push(text)
  }
  for (const element of document.body.querySelectorAll('*')) {
    for (const name of ['aria-label', 'title', 'placeholder']) {
      const value = element.getAttribute(name)
      if (value) out.push(value)
    }
  }
  return out
}

const fine = (extra: Partial<RefiningFineOz> = {}): RefiningFineOz[] => [
  {
    metal_id: 'Gold',
    estimated_content: 4.241,
    settled_content: 4.3,
    variance: 0.059,
    pool_oz: 4.1,
    ...extra,
  },
  {
    metal_id: 'Silver',
    estimated_content: 38.921,
    settled_content: 39.323,
    variance: 0.402,
    pool_oz: 37.5,
    ...extra,
  },
]

const noop = () => {}

function settlement(over: Parameters<typeof order>[0], withAction = true) {
  const view = order({ actions: withAction ? [action('settle')] : [], ...over })
  return (
    <RefinerSettlement
      order={view}
      pricing={pricing(view) as unknown as RefiningPricing}
      onRecordSettlement={noop}
      onResolveDispute={noop}
      onSettlementTypeChange={noop}
    />
  )
}

const parse: SettlementParse = {
  format: 'elemetal',
  supported: true,
  lines: [
    {
      line_reference: 'ELM-88431',
      unit: 'g',
      metal_id: 'Gold',
      weight: 139,
      purity: 0.581,
      fine_oz: 2.531,
      suggested_lot_id: null,
      status: 'matched',
    },
    {
      line_reference: 'ELM-88434',
      unit: 'g',
      metal_id: 'Gold',
      weight: 41.2,
      purity: 0.61,
      fine_oz: 0.808,
      suggested_lot_id: null,
      status: 'unmatched',
    },
    {
      // A line the refiner weighed in troy ounces: the parser names the unit
      // 't oz', and the screen prints it as toz.
      line_reference: 'ELM-88435',
      unit: 't oz',
      metal_id: 'Silver',
      weight: 3,
      purity: 0.33,
      fine_oz: 0.127,
      suggested_lot_id: null,
      status: 'extra',
    },
  ],
  not_on_invoice: [],
}

function matchLines() {
  const lots = order().lots
  const matched = { ...parse.lines[0]!, suggested_lot_id: lots[1]!.lot_id }
  const notOnInvoice = [{ lot_id: lots[0]!.lot_id, reference: 'Lot 2481-A', fine_oz: 4.199 }]
  return (
    <MatchLinesDrawer
      open
      setOpen={noop}
      parse={{ ...parse, lines: [matched, ...parse.lines.slice(1)], not_on_invoice: notOnInvoice }}
      lots={lots}
      onApply={noop}
    />
  )
}

const wrap = (node: React.ReactNode) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

// An order whose lots carry product names with "oz" in them.
const withNamedLots = () =>
  order({
    lots: [
      lot(1),
      lot(2, { lotOver: { product_name: PRODUCT_NAMES[0], form: 'Coin', bullion_id: null } }),
      lot(3, { lotOver: { product_name: PRODUCT_NAMES[1], form: 'Bar', bullion_id: null } }),
    ],
  })

const hasFigure = (texts: string[]) => texts.some((text) => /\d\.\d{3}/.test(text))

describe('the scan for a troy ounce printed as oz', () => {
  test('it counts a figure with oz and a per oz price', () => {
    expect(ozFindings(['4.241 oz gold'])).toHaveLength(1)
    expect(ozFindings(['2.531 oz'])).toHaveLength(1)
    expect(ozFindings(['4.199 oz est.'])).toHaveLength(1)
    expect(ozFindings(['$2,411.20 per oz'])).toHaveLength(1)
  })

  test('it counts a figure with t oz, and does not count toz', () => {
    expect(ozFindings(['5 t oz'])).toHaveLength(1)
    expect(ozFindings(['12.4 t oz'])).toHaveLength(1)
    expect(ozFindings(['5 toz', '12.4 toz gold'])).toEqual([])
  })

  test('it counts upper case and mixed case', () => {
    expect(ozFindings(['10 OZ'])).toHaveLength(1)
    expect(ozFindings(['10 Oz'])).toHaveLength(1)
    expect(ozFindings(['10 T OZ'])).toHaveLength(1)
  })

  test('it counts a no-break space or many spaces around the unit', () => {
    expect(ozFindings(['10\u00a0oz'])).toHaveLength(1)
    expect(ozFindings(['10   oz'])).toHaveLength(1)
    expect(ozFindings(['10 t\u00a0oz'])).toHaveLength(1)
    expect(ozFindings(['10 t   oz'])).toHaveLength(1)
  })

  test('it counts a slash and oz after a figure or a money amount', () => {
    expect(ozFindings(['$4,012.50/oz'])).toHaveLength(1)
    expect(ozFindings(['$4,012.50 / oz'])).toHaveLength(1)
  })

  test('it counts per troy oz and per with any white space before oz', () => {
    expect(ozFindings(['per troy oz'])).toHaveLength(1)
    expect(ozFindings(['per\u00a0oz'])).toHaveLength(1)
    expect(ozFindings(['per   oz'])).toHaveLength(1)
  })

  test('it does not count toz, a unit label with no figure, or a toz price', () => {
    expect(ozFindings(['10 toz', '10.0 toz', 'per toz', '/ toz', '$4,012.50/toz'])).toEqual([])
    expect(ozFindings(['Troy Oz', 'Pool Troy Oz Remediated'])).toEqual([])
  })

  test('it does not count toz, and it does not count a product name', () => {
    expect(ozFindings(['4.241 toz gold', '4.199 toz est.'])).toEqual([])
    expect(ozFindings(['1 oz Gold American Eagle', 'RS-2493-B · 10 oz Silver Bar'])).toEqual([])
    expect(ozFindings(['1 oz Gold American Eagle 4.241 oz gold'])).toHaveLength(1)
  })
})

describe('the refiner components print no figure with oz', () => {
  const pooledTotals = {
    settlement_type: 'pooled',
    expected_settlement: null,
    fine_oz: fine(),
    totals: {
      fee: 706,
      pool_remediation: null,
      payment_charge: 20,
      shipping: 0,
      pool_oz_remediated: 0.003,
      total: -726,
    },
  } as const

  test.each([
    ['Pending', { settlement: { state: 'Pending', settled_lots: 0, lot_count: 2 } }],
    [
      'Partial',
      {
        settlement: { state: 'Partial', settled_lots: 1, lot_count: 2 },
        fine_oz: fine({ variance: null }),
      },
    ],
    [
      'Settled, paid',
      {
        settlement: { state: 'Settled', settled_lots: 2, lot_count: 2 },
        settled_at: '2026-09-06T15:00:00Z',
      },
    ],
    [
      'Settled, pooled',
      {
        settlement: { state: 'Settled', settled_lots: 2, lot_count: 2 },
        settlement_type: 'pooled',
        settled_at: '2026-09-06T15:00:00Z',
      },
    ],
  ])('Settlement, %s, reads toz', (_name, over) => {
    render(settlement({ fine_oz: fine(), ...over } as never))
    const texts = screenTexts()
    expect(hasFigure(texts), 'the card drew no figure at all').toBe(true)
    expect(ozFindings(texts)).toEqual([])
  })

  test.each(['sell', 'buy'] as const)('Charges, %s, reads toz', (direction) => {
    render(<RefinerCharges view={order({ direction })} />)
    const texts = screenTexts()
    expect(ozFindings(texts)).toEqual([])
    if (direction === 'sell') expect(hasFigure(texts), 'no ounce figure drawn').toBe(true)
  })

  test.each([
    ['pooled', pooledTotals],
    ['paid', {}],
  ] as const)('Totals, %s, reads toz', (name, over) => {
    render(<RefinerTotals view={order(over as never)} />)
    const texts = screenTexts()
    expect(ozFindings(texts)).toEqual([])
    if (name === 'pooled') expect(hasFigure(texts), 'no ounce figure drawn').toBe(true)
  })

  test('the match-lines drawer reads toz', () => {
    render(matchLines())
    const texts = screenTexts()
    expect(hasFigure(texts), 'the drawer drew no ounce figure').toBe(true)
    expect(ozFindings(texts)).toEqual([])
  })

  test('the whole order screen, with product names in its lots, reads toz', async () => {
    stubApi(routesFor(withNamedLots()))
    wrap(<RefinerOrderScreen orderId={ORDER} />)
    await screen.findAllByRole('region', { name: 'Totals' })
    expect(ozFindings(screenTexts())).toEqual([])
  })
})

// A product name is data. It comes out of a screen as the catalog holds it,
// "1 oz" and all.
describe('a product name with oz is not changed on a screen', () => {
  test('the order screen shows each lot name as the catalog spells it', async () => {
    stubApi(routesFor(withNamedLots()))
    wrap(<RefinerOrderScreen orderId={ORDER} />)
    expect((await screen.findAllByText(PRODUCT_NAMES[0]!)).length).toBeGreaterThan(0)
    expect(screen.getAllByText(PRODUCT_NAMES[1]!).length).toBeGreaterThan(0)
  })

  test('the match-lines drawer shows the lot name in its select', () => {
    render(matchLines())
    expect(screenTexts().some((text) => text.includes(PRODUCT_NAMES[0]!))).toBe(true)
  })
})
