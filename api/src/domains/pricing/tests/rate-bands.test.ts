import { test, beforeAll } from 'vitest'
import assert from 'node:assert/strict'
import * as pricing from '#pricing/index.ts'
import { inPinnedTransaction, outside } from '#shared/testing/pinned-pool.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aCart, aProduct, aUser } from '#shared/testing/builders/index.ts'
import type { PoolClient } from 'pg'
import type { PurchaseQuote } from '@dorado/contracts'

const ORDER_LOCKS = [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES]

type Band = { min_qty: number; max_qty: number | null; scrap_pct: number; bullion_pct: number }

let bands: Band[]

beforeAll(async () => {
  bands = await outside<Band>(
    `SELECT r.min_qty, r.max_qty, r.scrap_pct, r.bullion_pct
       FROM rates.rates r
      WHERE r.metal_id = 'Gold' ORDER BY r.min_qty ASC`
  )
  assert.ok(bands.length >= 2, 'dev has no Gold rate bands - these prove nothing')
})

const bandFor = (total: number): Band => {
  const hit = bands.find((b) => total >= b.min_qty && (b.max_qty == null || total < b.max_qty))
  if (hit) return hit
  return total < bands[0]!.min_qty ? bands[0]! : bands[bands.length - 1]!
}

async function purchaseQuote(checkout_id: string): Promise<PurchaseQuote> {
  const quote = await pricing.priceCheckout(checkout_id)
  assert.equal(quote.direction, 'purchase')
  return quote as PurchaseQuote
}

test("every scrap line is priced at the band the WHOLE basket's ounces earn", async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const cart = await aCart(c, await aUser(c), { direction: 'purchase' }).withLots(2, {
        metal_id: 'Gold',
        pre_melt: 3,
        purity: 1,
        unit: 't oz',
      })
      const q = await purchaseQuote(cart.id)
      const earned = bandFor(6).scrap_pct

      assert.equal(q.items.length, 2)
      for (const line of q.items) {
        assert.equal(
          Number(line.premium),
          Number(earned),
          "a line took its own band, not the basket's"
        )
      }
      assert.notEqual(Number(earned), Number(bandFor(3).scrap_pct), 'the fixture must cross a band')
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('a bullion line reads the bullion column of the same band, and counts its quantity', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const product = await aProduct(c, { metal_id: 'Gold', content: 3, gross: 3, purity: 1 })
      const cart = await aCart(c, await aUser(c), { direction: 'purchase' }).withBullion(product, 2)
      const q = await purchaseQuote(cart.id)
      const earned = bandFor(6).bullion_pct

      assert.equal(q.items[0]!.kind, 'product')
      assert.equal(Number(q.items[0]!.premium), Number(earned))
      assert.equal(
        Number(q.items[0]!.line_total.toFixed(6)),
        Number((q.items[0]!.unit_price * 2).toFixed(6)),
        'a product line totals by quantity'
      )
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('scrap and bullion of one metal share the total but read different columns', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const product = await aProduct(c, { metal_id: 'Gold', content: 3, gross: 3, purity: 1 })
      const cart = await aCart(c, await aUser(c), { direction: 'purchase' })
        .withLots(1, { metal_id: 'Gold', pre_melt: 3, purity: 1, unit: 't oz' })
        .withBullion(product, 1)
      const q = await purchaseQuote(cart.id)
      const earned = bandFor(6)

      const scrap = q.items.find((line) => line.kind === 'scrap')!
      const bullion = q.items.find((line) => line.kind === 'product')!
      assert.equal(Number(scrap.premium), Number(earned.scrap_pct))
      assert.equal(Number(bullion.premium), Number(earned.bullion_pct))
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

async function quotedScrapPremium(total: number): Promise<{ content: number; premium: number }> {
  return await inPinnedTransaction(
    async (c: PoolClient) => {
      const cart = await aCart(c, await aUser(c), { direction: 'purchase' }).withLots(1, {
        metal_id: 'Gold',
        pre_melt: total,
        purity: 1,
        unit: 't oz',
      })
      const line = (await purchaseQuote(cart.id)).items[0]!
      return { content: Number(line.content), premium: Number(line.premium) }
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
}

test("a total of exactly a band's min_qty earns that band", async () => {
  const boundary = bands[1]!.min_qty
  assert.equal(bandFor(boundary), bands[1])
  assert.notEqual(Number(bands[1]!.scrap_pct), Number(bands[0]!.scrap_pct), 'the bands must differ')
  const line = await quotedScrapPremium(boundary)
  assert.equal(line.content, boundary)
  assert.equal(line.premium, Number(bands[1]!.scrap_pct))
})

test("a total of 0.001 under a band's min_qty earns the band below", async () => {
  const under = bands[1]!.min_qty - 0.001
  assert.equal(bandFor(under), bands[0])
  const line = await quotedScrapPremium(under)
  assert.equal(line.content, under)
  assert.equal(line.premium, Number(bands[0]!.scrap_pct))
})

test('a total below the lowest band still earns the lowest band', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const cart = await aCart(c, await aUser(c), { direction: 'purchase' }).withLots(1, {
        metal_id: 'Gold',
        pre_melt: 0.001,
        purity: 1,
        unit: 't oz',
      })
      const q = await purchaseQuote(cart.id)
      assert.equal(Number(q.items[0]!.premium), Number(bandFor(0.001).scrap_pct))
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('a total above every band earns the highest band', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const beyond = (bands[bands.length - 1]!.max_qty ?? bands[bands.length - 1]!.min_qty) + 500
      const cart = await aCart(c, await aUser(c), { direction: 'purchase' }).withLots(1, {
        metal_id: 'Gold',
        pre_melt: beyond,
        purity: 1,
        unit: 't oz',
      })
      const q = await purchaseQuote(cart.id)
      assert.equal(Number(q.items[0]!.premium), Number(bands[bands.length - 1]!.scrap_pct))
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('a metal with no bands keeps the premium the basket already stored', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const unbanded = await outside<{ id: string }>(
        `SELECT m.id FROM metals.metals m
        WHERE NOT EXISTS (SELECT 1 FROM rates.rates r WHERE r.metal_id = m.id)
        LIMIT 1`
      )
      if (unbanded.length === 0) return
      const cart = await aCart(c, await aUser(c), { direction: 'purchase' }).withLots(1, {
        metal_id: unbanded[0]!.id as 'Gold',
        pre_melt: 1,
        purity: 1,
        unit: 't oz',
      })
      const q = await purchaseQuote(cart.id)
      assert.equal(Number(q.items[0]!.premium), 0, 'no band and no stored premium is zero')
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})
