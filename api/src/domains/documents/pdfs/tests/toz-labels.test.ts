import { test } from 'vitest'
import assert from 'node:assert/strict'
import type { OrderLotView, OrderPricing, QuoteEstimateInput } from '@dorado/contracts'
import { documentRows } from '#documents/pdfs/render/documents/rows.ts'
import { buildQuoteEstimateHtml } from '#documents/pdfs/render/documents/quote-estimate.ts'
import { ounces, weightFact } from '#documents/pdfs/render/format.ts'
import { ozFindings, pageTexts } from '#shared/testing/toz-scan.ts'

// A troy ounce reads "toz" on a document. A product name is catalog data and
// stays as the catalog spells it.
//
// The scan in `#shared/testing/toz-scan.ts` takes the listed product names out
// of the text before it looks for a figure with "oz". Other tests here prove that
// each name is still on the document, so the strip cannot hide a name that was
// changed.
const PRODUCT_NAMES = ['1 oz Gold American Eagle', '10 oz Silver Bar']

const findings = (texts: string[]): string[] => ozFindings(texts, PRODUCT_NAMES)

const LAYOUTS = ['invoice', 'manifest', 'sale', 'quote'] as const

const lot = (id: string, name: string, over: Record<string, unknown>) =>
  ({
    id,
    order_id: 'order-1',
    lot_id: id,
    name,
    lot: {
      id,
      metal_id: 'Gold',
      quantity: 1,
      content: 1,
      purity: 0.583,
      pre_melt: 15,
      post_melt: 14.8,
      unit: 'g',
      reference: `Lot ${id}`,
      premium: 0.75,
      bullion_id: null,
      ...over,
    },
  }) as unknown as OrderLotView

const lines: OrderLotView[] = [
  lot('scrap-1', '14K Gold', {}),
  lot('scrap-2', 'Sterling Silver', { metal_id: 'Silver', purity: 0.925, premium: 0.8 }),
  lot('coin-1', PRODUCT_NAMES[0]!, { bullion_id: 'bullion-1', premium: 0.95, purity: 0.9999 }),
  lot('bar-1', PRODUCT_NAMES[1]!, {
    bullion_id: 'bullion-2',
    metal_id: 'Silver',
    quantity: 2,
    premium: 0.9,
    purity: 0.999,
  }),
  // A scrap line weighed in troy ounces. The stored unit is 't oz'.
  lot('scrap-3', 'Platinum Scrap', {
    metal_id: 'Platinum',
    unit: 't oz',
    pre_melt: 10,
    post_melt: 10,
  }),
]

const item = (id: string, metal_id: string, over: Record<string, unknown>) => ({
  id,
  kind: 'scrap',
  metal_id,
  content: 1,
  quantity: 1,
  premium: 0.75,
  retier_premium: null,
  unit_price: 100,
  line_total: 100,
  spot: 2400,
  fine: 0.429,
  oz_price: 1800,
  ...over,
})

const pricing = {
  order_id: 'order-1',
  direction: 'purchase',
  spots_at: '2026-12-14T15:00:00Z',
  spots_locked: false,
  items: [
    item('scrap-1', 'Gold', { fine: 0.429, oz_price: 1800, line_total: 772.2 }),
    item('scrap-2', 'Silver', {
      fine: 4,
      oz_price: 24,
      spot: 30,
      premium: 0.8,
      line_total: 96,
    }),
    item('coin-1', 'Gold', {
      kind: 'bullion',
      fine: 1,
      premium: 0.95,
      unit_price: 2280,
      line_total: 2280,
    }),
    item('scrap-3', 'Platinum', { fine: 9, oz_price: 900, spot: 1000, line_total: 810 }),
    item('bar-1', 'Silver', {
      kind: 'bullion',
      quantity: 2,
      fine: 20,
      spot: 30,
      premium: 0.9,
      unit_price: 270,
      line_total: 540,
    }),
  ],
  spots: [
    { metal_id: 'Gold', bid: 2400, ask: 2410 },
    { metal_id: 'Silver', bid: 30, ask: 31 },
  ],
  items_total: 3688.2,
} as unknown as OrderPricing

const quote = (): string =>
  buildQuoteEstimateHtml({
    order: { lots: lines },
    pricing,
    fees: [{ label: 'ACH', value: 'Free' }],
    parties: null,
  } as unknown as QuoteEstimateInput)

// The shared formatter prints a troy ounce as toz.
test('a troy-ounce figure on a document reads three decimals and toz', () => {
  assert.equal(ounces(0.429), '0.429 toz')
  assert.equal(ounces(4), '4.000 toz')
  assert.equal(ounces(120), '120.000 toz')
  assert.equal(ounces(1234.5678), '1,234.568 toz')
  assert.equal(ounces(null), '-', 'a missing figure reads a dash, not a unit')
})

// The rows print the fine weight and the price per toz.
test('a quote row prints its fine weight in toz and its price per toz', () => {
  const [gold, silver, coin, bar] = documentRows(lines, pricing, 'quote')
  assert.ok(gold!.facts.includes('Gold weight 0.429 toz'), `got ${JSON.stringify(gold!.facts)}`)
  assert.ok(
    gold!.facts.includes('Price $1,800.00 per toz (75% of spot)'),
    `got ${JSON.stringify(gold!.facts)}`
  )
  assert.ok(silver!.facts.includes('Silver weight 4.000 toz'), JSON.stringify(silver!.facts))
  assert.ok(coin!.facts.includes('Gold weight 1.000 toz'), JSON.stringify(coin!.facts))
  assert.ok(bar!.facts.includes('Silver weight 20.000 toz'), JSON.stringify(bar!.facts))
})

test('a bullion price still reads each, not per toz', () => {
  const [, , coin] = documentRows(lines, pricing, 'quote')
  assert.ok(coin!.facts.includes('Price $2,280.00 each (95% of spot)'), JSON.stringify(coin!.facts))
})

// The quote estimate paragraph prices the spots per toz.
test('the quote estimate paragraph prices the spots per toz', () => {
  const texts = pageTexts(quote())
  assert.ok(
    texts.some((text) => text.includes('gold $2,400.00 and silver $30.00 per toz.')),
    'the spot line does not end in "per toz."'
  )
})

// A weight printed with its unit. The stored unit is 't oz' and stays; the
// document prints "toz". The other units print as they are.
test('a weight in the troy-ounce unit prints toz', () => {
  assert.equal(weightFact(10, 't oz'), 'Weight 10.0 toz')
  assert.equal(weightFact(1234.56, 't oz'), 'Weight 1,234.6 toz')
})

test('a weight in grams, pennyweight or pounds prints as it did', () => {
  assert.equal(weightFact(10, 'g'), 'Weight 10.0 g')
  assert.equal(weightFact(2.5, 'dwt'), 'Weight 2.5 dwt')
  assert.equal(weightFact(2.5, 'lb'), 'Weight 2.5 lb')
  assert.equal(weightFact(null, 'g'), 'Weight - g')
})

test('a scrap row weighed in troy ounces prints toz on every layout', () => {
  for (const layout of LAYOUTS) {
    const platinum = documentRows(lines, pricing, layout).find(
      (row) => row.name === 'Platinum Scrap'
    )
    assert.ok(platinum!.facts.includes('Weight 10.0 toz'), `${layout}: ${JSON.stringify(platinum)}`)
  }
})

// The three renderers (format.ts, rows.ts and quote-estimate.ts) print no troy
// ounce as "oz". The Rate Sheet takes its text from SQL, so
// `rate-sheet-toz.test.ts` reads it from the database.
test('the scan finds a figure with oz and a per oz price', () => {
  assert.equal(findings(['0.429 oz']).length, 1)
  assert.equal(findings(['Gold weight 4 oz']).length, 1)
  assert.equal(findings(['Weight 10.0 t oz']).length, 1, 'a figure with t oz is a finding')
  assert.equal(findings(['Price $1,800.00 per oz (75% of spot)']).length, 1)
  assert.equal(findings(['0.429 toz', 'Price $1,800.00 per toz (75% of spot)']).length, 0)
  assert.equal(findings(['Weight 10.0 toz']).length, 0)
  assert.equal(findings(['1 oz Gold American Eagle', '10 oz Silver Bar']).length, 0)
  assert.equal(findings(['1 oz Gold American Eagle 0.429 oz']).length, 1)
})

test('no document prints a figure followed by oz, or a price per oz', () => {
  const shown = [
    ...[0.429, 4, 120, 1234.5678].map(ounces),
    ...LAYOUTS.flatMap((layout) =>
      documentRows(lines, pricing, layout).flatMap((row) => [row.name, row.figure, ...row.facts])
    ),
    ...pageTexts(quote()),
  ].filter((text): text is string => typeof text === 'string')
  assert.ok(
    shown.some((text) => /\d\.\d{3}/.test(text)),
    'the documents printed no ounce figure at all'
  )
  assert.deepEqual(findings(shown), [])
})

// Product names with "oz" come out unchanged.
test('a product name with oz comes out of a row unchanged', () => {
  for (const layout of LAYOUTS) {
    const names = documentRows(lines, pricing, layout).map((row) => row.name)
    for (const name of PRODUCT_NAMES) assert.ok(names.includes(name), `${layout} changed ${name}`)
  }
})

test('a product name with oz comes out of the quote estimate unchanged', () => {
  const texts = pageTexts(quote())
  for (const name of PRODUCT_NAMES) {
    assert.ok(
      texts.some((text) => text.includes(name)),
      `the quote estimate changed ${name}`
    )
  }
})
