import { test, afterAll, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { SettlementParse } from '@dorado/contracts'
import type { SettlementLine } from '@dorado/contracts'
import { Invalid } from '#shared/errors.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aRefiningOrder, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { pdfText } from '#shared/text/pdf-text.ts'
import { textPdf } from '#shared/text/tests/pdf-fixture.ts'
import * as delivery from '#documents/pdfs/delivery.ts'
import * as refining from '#refining/service.ts'
import { elemetalLines, isElemetal } from '#refining/settlement-parse/elemetal.ts'
import * as rules from '#refining/settlement-parse/rules.ts'
import { parseSettlement } from '#refining/settlement-parse/service.ts'

const held = vi.hoisted(() => ({ reads: 0 }))

vi.mock('#refining/service.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('#refining/service.ts')>()
  return {
    ...real,
    settlementLinesFor: (id: string) => {
      held.reads += 1
      return real.settlementLinesFor(id)
    },
  }
})

afterAll(async () => {
  await pool.end()
})

const STATEMENT = [
  'Elemetal Refining LLC - Settlement statement',
  'ELM-88431 · 139.0 g · 58.1% 2.531 oz',
  'ELM-88432 · 60.4 g · 72.6% 1.410 oz',
  'ELM-88433 · Silver · 1,196 g · 92.0%',
  'ELM-88434 · 41.2 g · 61.0% 0.808 oz',
  'Total fine 4.749 oz',
]

const NAMES = 'ABCDS'
const uuid = (name: string): string =>
  `00000000-0000-4000-8000-${String(NAMES.indexOf(name) + 1).padStart(12, '0')}`
const named = (id: string | null): string | null =>
  id === null ? null : NAMES[Number(id.slice(-12)) - 1]!

const lot = (name: string, fine_oz: number | null, extra: Partial<SettlementLine> = {}) =>
  ({
    id: uuid(name),
    lot_id: uuid(name),
    line_reference: null,
    metal_id: 'Gold',
    unit: 'g',
    post_melt: null,
    purity: null,
    matched_lot_id: null,
    status: 'unmatched',
    reference: `RS-2481-${name}`,
    fine_oz,
    matched_reference: null,
    matched_order_reference: null,
    ...extra,
  }) as SettlementLine

test('the Elemetal parser reads reference, weight, unit, purity and fine oz from a text PDF', async () => {
  const [text] = await pdfText(textPdf(STATEMENT))
  assert.equal(isElemetal(text), true)
  const lines = elemetalLines(text)
  assert.equal(lines.length, 4)
  assert.deepEqual(lines[0], {
    line_reference: 'ELM-88431',
    unit: 'g',
    metal_id: null,
    weight: 139,
    purity: 0.581,
    fine_oz: 2.531,
  })
  assert.equal(lines[2]!.metal_id, 'Silver')
  assert.equal(lines[2]!.weight, 1196)
  assert.equal(lines[2]!.fine_oz, 35.376, 'a line with no printed fine oz is weighed from grams')
  assert.equal(lines[3]!.fine_oz, 0.808, 'the total after the last line is not read as its fine oz')
})

test('text from any other refiner is not Elemetal and parses to no lines', () => {
  const text = 'Acme Assay Co\nLot 77 · 12.0 g · 58.5%'
  assert.equal(isElemetal(text), false)
  assert.deepEqual(elemetalLines(text), [])
  assert.deepEqual(rules.unsupported(), {
    format: null,
    supported: false,
    lines: [],
    not_on_invoice: [],
  })
})

test('a stored line reference wins, then the nearest fine oz in the same metal, one lot per line', async () => {
  const [text] = await pdfText(textPdf(STATEMENT))
  const lines = elemetalLines(text)
  const parsed = rules.suggested('elemetal', lines, [
    lot('A', 1.0, { line_reference: 'elm-88431' }),
    lot('B', 1.4),
    lot('C', 1.45),
    lot('D', 3.0),
    lot('S', 50, { metal_id: 'Silver' }),
  ])
  assert.doesNotThrow(() => SettlementParse.parse(parsed))
  assert.deepEqual(
    parsed.lines.map((l) => [l.line_reference, named(l.suggested_lot_id), l.status, l.metal_id]),
    [
      ['ELM-88431', 'A', 'matched', 'Gold'],
      ['ELM-88432', 'B', 'matched', 'Gold'],
      ['ELM-88433', null, 'unmatched', 'Silver'],
      ['ELM-88434', null, 'unmatched', null],
    ]
  )
  assert.deepEqual(
    parsed.not_on_invoice.map((l) => named(l.lot_id)),
    ['C', 'D', 'S']
  )
  assert.deepEqual(Object.keys(parsed.not_on_invoice[0]!).sort(), [
    'fine_oz',
    'lot_id',
    'reference',
  ])
})

test('a line with no lot of its metal left is extra', async () => {
  const [text] = await pdfText(textPdf(STATEMENT))
  const lines = elemetalLines(text)
  const parsed = rules.suggested('elemetal', lines, [lot('A', 2.5)])
  assert.deepEqual(
    parsed.lines.map((l) => [named(l.suggested_lot_id), l.status]),
    [
      ['A', 'matched'],
      [null, 'extra'],
      [null, 'extra'],
      [null, 'extra'],
    ]
  )
  assert.deepEqual(parsed.not_on_invoice, [])
})

const MiB = 1024 * 1024

const inRefining = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.FULFILLMENTS] })

async function withSettlement(c: PoolClient, statement: Buffer, lots: number) {
  const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(lots)
  const refiner = await aRefiningOrder(c, order)
  await delivery.importRefiningDocument(refiner.id, 'settlement', statement)
  return refiner
}

const OTHER_REFINER = ['Acme Assay Co', 'Lot 77 · 12.0 g · 58.5%']

for (const [kind, lines] of [
  ['an Elemetal', STATEMENT],
  ['a non-Elemetal', OTHER_REFINER],
] as const) {
  test(`${kind} statement whose text blocks pass the 4 MiB bound is refused as Invalid and its lots are not read`, async () => {
    await inRefining(async (c) => {
      const statement = textPdf([...lines], { filler: 5 * MiB })
      const refiner = await withSettlement(c, statement, 1)
      held.reads = 0
      const refusal = await parseSettlement(refiner.id, async () => statement).then(
        () => null,
        (err: unknown) => err
      )
      assert.ok(refusal instanceof Invalid, `the parse ended with ${String(refusal)}`)
      assert.match(refusal.message, new RegExp(refiner.id), 'the message does not name the order')
      assert.equal(held.reads, 0, 'the lots were read for a statement that was not read whole')
    })
  })
}

test('an Elemetal statement read whole gives the same suggestion, and the lots are read once', async () => {
  await inRefining(async (c) => {
    const statement = textPdf(['Elemetal Refining LLC', 'ELM-88431 · 10.0 g · 92.5% 0.297 oz'])
    const refiner = await withSettlement(c, statement, 2)
    const [first, second] = (await refining.settlementLinesFor(refiner.id)).map((l) => l.lot_id)
    await c.query(`UPDATE inventory.lots SET line_reference = 'ELM-88431' WHERE id = $1`, [first])
    held.reads = 0
    const parsed = SettlementParse.parse(await parseSettlement(refiner.id, async () => statement))
    assert.equal(parsed.format, 'elemetal')
    assert.equal(parsed.supported, true)
    assert.deepEqual(
      parsed.lines.map((l) => [l.line_reference, l.suggested_lot_id, l.status]),
      [['ELM-88431', first, 'matched']]
    )
    assert.deepEqual(
      parsed.not_on_invoice.map((l) => l.lot_id),
      [second]
    )
    assert.equal(held.reads, 1, 'the lots were not read once')
  })
})

test('a statement from another refiner read whole is unsupported, and the lots are not read', async () => {
  await inRefining(async (c) => {
    const statement = textPdf(OTHER_REFINER)
    const refiner = await withSettlement(c, statement, 1)
    held.reads = 0
    const parsed = await parseSettlement(refiner.id, async () => statement)
    assert.deepEqual(parsed, { format: null, supported: false, lines: [], not_on_invoice: [] })
    assert.equal(held.reads, 0, 'the lots were read for a statement of another refiner')
  })
})
