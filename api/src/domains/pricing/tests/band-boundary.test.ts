import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import * as pricing from '#pricing/index.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { BANDS, minQtysByAscendingId, setBands, type Band } from '#shared/testing/band-fixtures.ts'
import {
  aCart,
  aLead,
  anEstimateItem,
  anOrder,
  aProduct,
  aUser,
  estimateKindId,
  type MetalName,
} from '#shared/testing/builders/index.ts'
import * as lotsRepo from '#db/inventory/lots/repo.ts'
import { OrderPreviewBody } from '@dorado/contracts'

afterAll(async () => {
  await pool.end()
})

const inBands = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.RATES, LOCKS.ORDERS, LOCKS.USERS],
  })

type Kind = 'scrap' | 'bullion'
type Leg = { metal: MetalName; scrap: number; lots: number; pieces: number; counted: number }
type Stack = { metal: MetalName; total: number; rest: number; lots?: number; pieces?: number }
type Reading = {
  lines: { metal: string; kind: Kind; premium: number }[]
  ounces: Record<string, number>
  value: number | null
}
type Read = {
  name: string
  countsBullion: boolean
  pricesBullion: boolean
  unbanded: number
  run: (c: PoolClient, legs: Leg[]) => Promise<Reading>
}
type Expectation = {
  bands: Partial<Record<MetalName, Band[]>>
  band: Partial<Record<MetalName, number | null>>
}
type Case = Expectation & { name: string; stacks: Stack[]; middleId?: number }
type LineSpec = Parameters<ReturnType<typeof anOrder>['withLines']>[number]

const onePiece = (c: PoolClient, metal: MetalName) =>
  aProduct(c, { metal_id: metal, content: 1, gross: 1, purity: 1 })

async function ouncesOf(c: PoolClient, lot_ids: string[]): Promise<Record<string, number>> {
  const { rows } = await c.query<{ metal_id: string; oz: number }>(
    `SELECT li.metal_id,
            sum(CASE WHEN li.bullion_id IS NULL THEN li.content
                     ELSE li.content * li.quantity END)::float8 AS oz
       FROM inventory.lots li
      WHERE li.id = ANY($1::uuid[])
      GROUP BY li.metal_id`,
    [lot_ids]
  )
  return Object.fromEntries(rows.map((row) => [row.metal_id, Number(row.oz)]))
}

async function leadOunces(c: PoolClient, lead_id: string): Promise<Record<string, number>> {
  const { rows } = await c.query<{ metal_id: string; oz: number }>(
    `SELECT i.metal_id,
            sum(i.weight * u.grams / troy.grams * i.custom_purity)::float8 AS oz
       FROM leads.estimate_items i
       JOIN leads.weight_units u ON u.id = i.unit_id
       JOIN leads.weight_units troy ON troy.key = 'troy_oz'
      WHERE i.lead_id = $1
      GROUP BY i.metal_id`,
    [lead_id]
  )
  return Object.fromEntries(rows.map((row) => [row.metal_id, Number(row.oz)]))
}

async function bidsOf(c: PoolClient): Promise<Record<string, number>> {
  const { rows } = await c.query<{ metal_id: string; bid: number }>(
    `SELECT metal_id, bid FROM spots.resolved`
  )
  return Object.fromEntries(rows.map((row) => [row.metal_id, Number(row.bid)]))
}

async function anOrderOf(c: PoolClient, legs: Leg[]) {
  const lines: LineSpec[] = []
  for (const leg of legs) {
    for (let i = 0; leg.scrap > 0 && i < leg.lots; i += 1) {
      lines.push({ metal_id: leg.metal, content: leg.scrap / leg.lots, quantity: 1 })
    }
    if (leg.pieces > 0) {
      const product = await onePiece(c, leg.metal)
      lines.push({
        metal_id: leg.metal,
        bullion_id: product.id,
        content: 1,
        quantity: leg.pieces,
      })
    }
  }
  return await anOrder(c, await aUser(c), { direction: 'purchase' }).withLines(...lines)
}

async function aLeadOf(c: PoolClient, legs: Leg[]) {
  const lead = await aLead(c)
  const scrap = await estimateKindId(c, 'scrap')
  const bullion = await estimateKindId(c, 'bullion')
  for (const leg of legs) {
    for (let i = 0; leg.scrap > 0 && i < leg.lots; i += 1) {
      await anEstimateItem(c, lead.id, {
        metal_id: leg.metal,
        weight: leg.scrap / leg.lots,
        custom_purity: 1,
        kind_id: scrap,
      })
    }
    if (leg.pieces > 0) {
      await anEstimateItem(c, lead.id, {
        metal_id: leg.metal,
        weight: leg.pieces,
        custom_purity: 1,
        kind_id: bullion,
      })
    }
  }
  return lead
}

const quote: Read = {
  name: 'the checkout quote',
  countsBullion: true,
  pricesBullion: true,
  unbanded: 0,
  async run(c, legs) {
    const plan = aCart(c, await aUser(c), { direction: 'purchase' })
    for (const leg of legs) {
      if (leg.scrap > 0) {
        plan.withLots(leg.lots, {
          metal_id: leg.metal,
          pre_melt: leg.scrap / leg.lots,
          purity: 1,
          unit: 't oz',
        })
      }
      if (leg.pieces > 0) plan.withBullion(await onePiece(c, leg.metal), leg.pieces)
    }
    const cart = await plan
    const priced = await pricing.priceCheckout(cart.id, c)
    assert.equal(priced.direction, 'purchase')
    return {
      lines: priced.items.map((item) => ({
        metal: String(item.metal_id),
        kind: item.kind === 'scrap' ? 'scrap' : 'bullion',
        premium: item.premium,
      })),
      ounces: await ouncesOf(c, cart.lot_ids),
      value: null,
    }
  },
}

const orderPricing: Read = {
  name: 'the order pricing',
  countsBullion: true,
  pricesBullion: true,
  unbanded: 0,
  async run(c, legs) {
    const order = await anOrderOf(c, legs)
    const priced = await pricing.priceOrder(order.id, c)
    return {
      lines: priced.items.map((item) => {
        assert.equal(item.premium, item.retier_premium ?? 0, 'the premium is not the band')
        return {
          metal: item.metal_id,
          kind: item.kind === 'scrap' ? 'scrap' : 'bullion',
          premium: item.premium,
        }
      }),
      ounces: await ouncesOf(
        c,
        order.lots.map((lot) => lot.lot_id)
      ),
      value: null,
    }
  },
}

const preview: Read = {
  name: 'the order preview',
  countsBullion: true,
  pricesBullion: true,
  unbanded: 0,
  async run(c, legs) {
    const owner = await aUser(c)
    const slots: { metal: MetalName; kind: Kind }[] = []
    const lots: object[] = []
    for (const leg of legs) {
      for (let i = 0; leg.scrap > 0 && i < leg.lots; i += 1) {
        const pre_melt = leg.scrap / leg.lots
        lots.push({ metal_id: leg.metal, pre_melt, purity: 1, unit: 't oz' })
        slots.push({ metal: leg.metal, kind: 'scrap' })
      }
      if (leg.pieces > 0) {
        const product = await onePiece(c, leg.metal)
        lots.push({ bullion_id: product.id, quantity: leg.pieces })
        slots.push({ metal: leg.metal, kind: 'bullion' })
      }
    }
    const body = OrderPreviewBody.parse({ kind: 'customer_purchase', user_id: owner.id, lots })
    const priced = await pricing.previewOrder(body, c)
    return {
      lines: priced.lines.map((line) => ({
        metal: line.metal_id,
        kind: slots[line.position]!.kind,
        premium: line.premium,
      })),
      ounces: Object.fromEntries(priced.fine_oz.map((fine) => [fine.metal_id, fine.oz])),
      value: null,
    }
  },
}

const leadEstimate: Read = {
  name: 'the lead estimate',
  countsBullion: true,
  pricesBullion: true,
  unbanded: 0,
  async run(c, legs) {
    const lead = await aLeadOf(c, legs)
    const estimate = await pricing.leadEstimate(lead.id, c)
    return {
      lines: estimate.items.map((item) => ({
        metal: item.metal_id,
        kind: item.kind === 'bullion' ? 'bullion' : 'scrap',
        premium: item.premium,
      })),
      ounces: await leadOunces(c, lead.id),
      value: null,
    }
  },
}

const leadTotals: Read = {
  name: 'the lead estimate totals',
  countsBullion: true,
  pricesBullion: true,
  unbanded: 0,
  async run(c, legs) {
    const lead = await aLeadOf(c, legs)
    const totals = await pricing.leadEstimateTotals([lead.id], c)
    assert.equal(totals.length, 1)
    return { lines: [], ounces: await leadOunces(c, lead.id), value: totals[0]!.total }
  },
}

const profit: Read = {
  name: 'the profit breakdown',
  countsBullion: false,
  pricesBullion: false,
  unbanded: 1,
  async run(c, legs) {
    const order = await anOrderOf(c, legs)
    const breakdown = await pricing.profitBreakdown(order.id, c)
    const lines: Reading['lines'] = []
    for (const leg of legs) {
      if (leg.scrap === 0) continue
      const share = breakdown.shares.find(
        (s) => s.category === 'scrap' && s.party === 'customer' && s.metal_id === leg.metal
      )
      assert.ok(share, `the breakdown has no scrap share for ${leg.metal}`)
      lines.push({ metal: leg.metal, kind: 'scrap', premium: share.content / leg.scrap })
    }
    const scrapLots = order.lots.filter((lot) => lot.bullion_id === null).map((lot) => lot.lot_id)
    return { lines, ounces: await ouncesOf(c, scrapLots), value: null }
  },
}

const READS = [quote, orderPricing, preview, leadEstimate, leadTotals, profit]

const close = (actual: number, expected: number, what: string) =>
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `${what}: paid ${actual}, the band says ${expected}`
  )

function verify(
  read: Read,
  reading: Reading,
  legs: Leg[],
  { bands, band }: Expectation,
  bids: Record<string, number>
): void {
  let value = 0
  for (const leg of legs) {
    const index = band[leg.metal]
    const held = index === null || index === undefined ? null : bands[leg.metal]![index]!
    const pct = (kind: Kind) =>
      held === null ? read.unbanded : kind === 'scrap' ? held.scrap_pct : held.bullion_pct
    assert.equal(
      reading.ounces[leg.metal],
      leg.counted,
      `${read.name} sums ${reading.ounces[leg.metal]} of ${leg.metal}, not ${leg.counted}`
    )
    value += bids[leg.metal]! * (leg.scrap * pct('scrap') + leg.pieces * pct('bullion'))
    if (reading.value !== null) continue

    for (const kind of ['scrap', 'bullion'] as const) {
      if (kind === 'bullion' && !read.pricesBullion) continue
      const ounces = kind === 'scrap' ? leg.scrap : leg.pieces
      const mine = reading.lines.filter((line) => line.metal === leg.metal && line.kind === kind)
      assert.equal(mine.length > 0, ounces > 0, `${read.name} ${leg.metal} ${kind} lines`)
      for (const line of mine) close(line.premium, pct(kind), `${read.name} ${leg.metal} ${kind}`)
    }
  }
  if (reading.value !== null) {
    assert.ok(
      Math.abs(reading.value - value) < 1e-6 * Math.max(1, value),
      `${read.name} totalled ${reading.value}, the band says ${value}`
    )
  }
}

const legsFor = (read: Read, stacks: Stack[]): Leg[] =>
  stacks.map((stack) => ({
    metal: stack.metal,
    scrap: read.countsBullion ? stack.rest : stack.total,
    lots: stack.lots ?? 1,
    pieces: stack.pieces ?? 1,
    counted: stack.total,
  }))

async function priceAndVerify(c: PoolClient, read: Read, k: Case): Promise<void> {
  for (const [metal, bands] of Object.entries(k.bands)) {
    await setBands(c, metal as MetalName, bands, k.middleId)
  }
  if (k.middleId !== undefined) {
    const held = await minQtysByAscendingId(c, 'Gold')
    const mins = k.bands.Gold!.map((b) => b.min_qty)
    assert.notEqual(held[0], Math.min(...mins), 'the lowest band holds the lowest id')
    assert.notEqual(held[0], Math.max(...mins), 'the highest band holds the lowest id')
    assert.equal(held[1], k.bands.Gold![k.middleId]!.min_qty, 'the paid band holds the middle id')
  }
  const legs = legsFor(read, k.stacks)
  const reading = await read.run(c, legs)
  verify(read, reading, legs, k, await bidsOf(c))
}

const gold = (total: number, rest: number): Stack => ({ metal: 'Gold', total, rest })
const silver = (total: number, rest: number): Stack => ({ metal: 'Silver', total, rest })
const twoMetals = { Gold: BANDS.stairs, Silver: BANDS.silver }

const CASES: Case[] = [
  {
    name: 'a total of exactly the boundary is paid the upper band',
    bands: { Gold: BANDS.stairs },
    stacks: [gold(5, 4)],
    band: { Gold: 1 },
  },
  {
    name: 'a total of 0.001 below the boundary is paid the lower band',
    bands: { Gold: BANDS.stairs },
    stacks: [gold(4.999, 3.999)],
    band: { Gold: 0 },
  },
  {
    name: 'a total of 0.001 above the boundary is paid the upper band',
    bands: { Gold: BANDS.stairs },
    stacks: [gold(5.001, 4.001)],
    band: { Gold: 1 },
  },
  {
    name: 'a total of exactly the last band min_qty is paid the last band',
    bands: { Gold: BANDS.stairs },
    stacks: [gold(10, 9)],
    band: { Gold: 2 },
  },
  {
    name: 'a total of exactly the lowest min_qty is paid the lowest band',
    bands: { Gold: BANDS.floor },
    stacks: [gold(2, 1)],
    band: { Gold: 0 },
  },
  {
    name: 'a total far above the last min_qty is paid the last band',
    bands: { Gold: BANDS.stairs },
    stacks: [gold(1000, 999)],
    band: { Gold: 2 },
  },
  {
    name: 'a total of exactly the last max_qty is paid the last band',
    bands: { Gold: BANDS.capped },
    stacks: [gold(10, 9)],
    band: { Gold: 1 },
  },
  {
    name: 'a total above the last max_qty is paid the last band',
    bands: { Gold: BANDS.capped },
    stacks: [gold(11, 10)],
    band: { Gold: 1 },
  },
  {
    name: 'a total below a lowest band that starts above zero is paid the lowest band',
    bands: { Gold: BANDS.floor },
    stacks: [gold(1.999, 0.999)],
    band: { Gold: 0 },
  },
  {
    name: 'a total in a gap between two bands is paid the band with the highest min_qty',
    bands: { Gold: BANDS.gap },
    stacks: [gold(6, 5)],
    band: { Gold: 1 },
  },
  {
    name: 'scrap lots that sum to exactly the boundary are paid the upper band',
    bands: { Gold: BANDS.stairs },
    stacks: [{ metal: 'Gold', total: 5, rest: 4, lots: 2 }],
    band: { Gold: 1 },
  },
  {
    name: 'a bullion line counts its quantity toward a total of exactly the boundary',
    bands: { Gold: BANDS.stairs },
    stacks: [{ metal: 'Gold', total: 5, rest: 3, pieces: 2 }],
    band: { Gold: 1 },
  },
  {
    name: 'a total of exactly the max_qty that opens a gap is paid the band that starts beyond the gap',
    bands: { Gold: BANDS.gap },
    stacks: [gold(5, 4)],
    band: { Gold: 1 },
  },
  {
    name: 'a total above the last max_qty is paid the band with the highest min_qty, whatever the id order',
    bands: { Gold: BANDS.threeCapped },
    stacks: [gold(25, 24)],
    band: { Gold: 2 },
    middleId: 2,
  },
  {
    name: 'a total of exactly the last max_qty is paid the band with the highest min_qty, whatever the id order',
    bands: { Gold: BANDS.threeCapped },
    stacks: [gold(20, 19)],
    band: { Gold: 2 },
    middleId: 2,
  },
  {
    name: 'a total in a gap is paid the band with the highest min_qty, whatever the id order',
    bands: { Gold: BANDS.threeGap },
    stacks: [gold(11, 10)],
    band: { Gold: 2 },
    middleId: 2,
  },
  {
    name: 'a total below a lowest band that starts above zero is paid the lowest band, whatever the id order',
    bands: { Gold: BANDS.floor },
    stacks: [gold(1.5, 0.5)],
    band: { Gold: 0 },
    middleId: 0,
  },
  {
    name: 'a metal with no band is paid no band',
    bands: { Gold: [] },
    stacks: [gold(5, 4)],
    band: { Gold: null },
  },
  {
    name: 'each metal is paid the band of its own total, gold on the boundary',
    bands: twoMetals,
    stacks: [gold(5, 4), silver(4.999, 3.999)],
    band: { Gold: 1, Silver: 0 },
  },
  {
    name: 'each metal is paid the band of its own total, silver on the boundary',
    bands: twoMetals,
    stacks: [gold(4.999, 3.999), silver(5, 4)],
    band: { Gold: 0, Silver: 1 },
  },
  {
    name: 'two metals just below the boundary are not summed into the upper band',
    bands: twoMetals,
    stacks: [gold(4.999, 3.999), silver(4.999, 3.999)],
    band: { Gold: 0, Silver: 0 },
  },
]

for (const read of READS) {
  for (const k of CASES) {
    test(`${read.name}: ${k.name}`, async () => {
      await inBands(async (c) => priceAndVerify(c, read, k))
    })
  }
}

test('one basket at exactly the boundary earns the same band in the quote, the order, the preview and the lead estimate', async () => {
  await inBands(async (c) => {
    const k: Case = {
      name: 'one basket',
      bands: { Gold: BANDS.stairs },
      stacks: [gold(5, 4)],
      band: { Gold: 1 },
    }
    await setBands(c, 'Gold', BANDS.stairs)
    const bids = await bidsOf(c)
    const priced: { name: string; scrap: number; bullion: number }[] = []
    for (const read of [quote, orderPricing, preview, leadEstimate, leadTotals]) {
      const legs = legsFor(read, k.stacks)
      const reading = await read.run(c, legs)
      verify(read, reading, legs, k, bids)
      if (reading.value === null) {
        const paid = (kind: Kind) => reading.lines.find((line) => line.kind === kind)!.premium
        priced.push({ name: read.name, scrap: paid('scrap'), bullion: paid('bullion') })
      }
    }
    assert.equal(priced.length, 4)
    for (const one of priced) {
      assert.deepEqual(
        { scrap: one.scrap, bullion: one.bullion },
        { scrap: BANDS.stairs[1]!.scrap_pct, bullion: BANDS.stairs[1]!.bullion_pct },
        `${one.name} paid another band`
      )
    }
  })
})

const stairs: Expectation = { bands: { Gold: BANDS.stairs }, band: { Gold: 1 } }

test('the profit breakdown counts scrap only: scrap of exactly the boundary with bullion beside is paid the upper band', async () => {
  await inBands(async (c) => {
    await setBands(c, 'Gold', BANDS.stairs)
    const legs: Leg[] = [{ metal: 'Gold', scrap: 5, lots: 1, pieces: 1, counted: 5 }]
    verify(profit, await profit.run(c, legs), legs, stairs, await bidsOf(c))
  })
})

test('the profit breakdown does not carry bullion into the scrap total', async () => {
  await inBands(async (c) => {
    await setBands(c, 'Gold', BANDS.stairs)
    const legs: Leg[] = [{ metal: 'Gold', scrap: 5, lots: 1, pieces: 5, counted: 5 }]
    verify(profit, await profit.run(c, legs), legs, stairs, await bidsOf(c))
  })
})

test('the profit breakdown pays scrap under the boundary the lower band however much bullion lies beside it', async () => {
  await inBands(async (c) => {
    await setBands(c, 'Gold', BANDS.stairs)
    const legs: Leg[] = [{ metal: 'Gold', scrap: 4, lots: 1, pieces: 5, counted: 4 }]
    const lower: Expectation = { bands: { Gold: BANDS.stairs }, band: { Gold: 0 } }
    verify(profit, await profit.run(c, legs), legs, lower, await bidsOf(c))
  })
})

test('the order preview of Refiner Sale lots pays a total of exactly the boundary the upper band', async () => {
  await inBands(async (c) => {
    await setBands(c, 'Gold', BANDS.stairs)
    const lot = await lotsRepo.create({ metal_id: 'Gold', pre_melt: 5, purity: 1, unit: 't oz' }, c)
    const priced = await pricing.previewOrder({ kind: 'refiner_sale', lot_ids: [lot.id] }, c)
    assert.equal(priced.fine_oz.find((fine) => fine.metal_id === 'Gold')?.oz, 5)
    close(priced.lines[0]!.premium, BANDS.stairs[1]!.scrap_pct, 'the Refiner Sale lot')
  })
})

test('the order preview of Refiner Sale lots pays a total 0.001 below the boundary the lower band', async () => {
  await inBands(async (c) => {
    await setBands(c, 'Gold', BANDS.stairs)
    const lot = await lotsRepo.create(
      { metal_id: 'Gold', pre_melt: 4.999, purity: 1, unit: 't oz' },
      c
    )
    const priced = await pricing.previewOrder({ kind: 'refiner_sale', lot_ids: [lot.id] }, c)
    assert.equal(priced.fine_oz.find((fine) => fine.metal_id === 'Gold')?.oz, 4.999)
    close(priced.lines[0]!.premium, BANDS.stairs[0]!.scrap_pct, 'the Refiner Sale lot')
  })
})

test('the lead ranking orders by the value the band at the boundary gives', async () => {
  await inBands(async (c) => {
    await setBands(c, 'Gold', BANDS.stairs)
    const kinds = {
      scrap: await estimateKindId(c, 'scrap'),
      bullion: await estimateKindId(c, 'bullion'),
    }
    const onBoundary = await aLead(c)
    await anEstimateItem(c, onBoundary.id, {
      metal_id: 'Gold',
      weight: 5,
      custom_purity: 1,
      kind_id: kinds.scrap,
    })
    const below = await aLead(c)
    await anEstimateItem(c, below.id, {
      metal_id: 'Gold',
      weight: 4.999,
      custom_purity: 1,
      kind_id: kinds.bullion,
    })

    const ids = [onBoundary.id, below.id]
    assert.deepEqual(await pricing.leadEstimateRank(ids, 'asc', c), [below.id, onBoundary.id])
    assert.deepEqual(await pricing.leadEstimateRank(ids, 'desc', c), [onBoundary.id, below.id])
  })
})

test('the order pricing keeps the percent of a lot under an override and counts its ounces toward the band', async () => {
  await inBands(async (c) => {
    await setBands(c, 'Gold', BANDS.stairs)
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLines(
      { metal_id: 'Gold', content: 2, quantity: 1 },
      { metal_id: 'Gold', content: 3, quantity: 1 }
    )
    await lotsRepo.update(order.lots[1]!.lot_id, { premium: 0.5, premium_override: true }, c)
    assert.deepEqual(
      await ouncesOf(
        c,
        order.lots.map((lot) => lot.lot_id)
      ),
      { Gold: 5 }
    )

    const priced = await pricing.priceOrder(order.id, c)
    const line = (n: number) => priced.items.find((item) => item.id === order.lots[n]!.id)!
    assert.equal(line(0).retier_premium, BANDS.stairs[1]!.scrap_pct)
    assert.equal(line(0).premium, BANDS.stairs[1]!.scrap_pct)
    assert.equal(line(1).retier_premium, null)
    assert.equal(line(1).premium, 0.5)
  })
})

test('the order preview keeps the percent typed on a lot and counts its ounces toward the band', async () => {
  await inBands(async (c) => {
    await setBands(c, 'Gold', BANDS.stairs)
    const scrap = { metal_id: 'Gold', purity: 1, unit: 't oz' }
    const body = OrderPreviewBody.parse({
      kind: 'customer_purchase',
      user_id: (await aUser(c)).id,
      lots: [
        { ...scrap, pre_melt: 2 },
        { ...scrap, pre_melt: 3, premium: 0.5 },
      ],
    })

    const priced = await pricing.previewOrder(body, c)
    assert.equal(priced.fine_oz.find((fine) => fine.metal_id === 'Gold')?.oz, 5)
    assert.equal(priced.lines[0]!.premium, BANDS.stairs[1]!.scrap_pct)
    assert.equal(priced.lines[1]!.premium, 0.5)
  })
})

test('the profit breakdown gives a bullion line no band percent: its customer share is its whole content', async () => {
  await inBands(async (c) => {
    await setBands(c, 'Gold', BANDS.stairs)
    const order = await anOrderOf(c, [{ metal: 'Gold', scrap: 5, lots: 1, pieces: 1, counted: 5 }])
    const breakdown = await pricing.profitBreakdown(order.id, c)

    const share = (party: string) =>
      breakdown.shares.find(
        (s) => s.category === 'bullion' && s.party === party && s.metal_id === 'Gold'
      )!
    close(share('customer').content, 1, 'the bullion content the customer holds')
    close(share('customer').percentage, 100, 'the bullion share the customer holds')
    close(share('dorado').content, 0, 'the bullion content Dorado holds')
    close(share('refiner').content, 0, 'the bullion content the refiner holds')
  })
})
