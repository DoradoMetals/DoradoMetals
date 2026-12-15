import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { BANDS, setBands } from '#shared/testing/band-fixtures.ts'
import { aProduct, aUser, anOrder } from '#shared/testing/builders/index.ts'
import * as lotsRepo from '#db/inventory/lots/repo.ts'
import { retierPremiums } from '#orders/service.ts'

afterAll(async () => {
  await pool.end()
})

const inOrders = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.RATES, LOCKS.ORDERS, LOCKS.USERS],
  })

const STALE = 0.7
const OVERRIDE = 0.5

type Stored = { id: string; premium: number; premium_override: boolean }

// plain scrap, scrap under an override, and 1 oz bullion pieces
async function aPurchaseOf(c: PoolClient, scrap: number, kept: number, beside: number) {
  const product = await aProduct(c, { metal_id: 'Gold', content: 1, gross: 1, purity: 1 })
  const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLines(
    { metal_id: 'Gold', content: scrap, quantity: 1, premium: STALE },
    { metal_id: 'Gold', content: kept, quantity: 1, premium: STALE },
    { metal_id: 'Gold', bullion_id: product.id, content: 1, quantity: beside, premium: STALE }
  )
  const [plain, held, bullion] = order.lots.map((lot) => lot.lot_id)
  await lotsRepo.update(held!, { premium: OVERRIDE, premium_override: true }, c)
  return { order, plain: plain!, held: held!, bullion: bullion! }
}

async function storedOf(c: PoolClient, id: string): Promise<Stored> {
  const { rows } = await c.query<Stored>(
    `SELECT id, premium::float8 AS premium, premium_override FROM inventory.lots WHERE id = $1`,
    [id]
  )
  return rows[0]!
}

async function ouncesOf(c: PoolClient, order_id: string): Promise<number> {
  const { rows } = await c.query<{ oz: number }>(
    `SELECT sum(CASE WHEN li.bullion_id IS NULL THEN li.content
                     ELSE li.content * li.quantity END)::float8 AS oz
       FROM orders.lots ol JOIN inventory.lots li ON li.id = ol.lot_id
      WHERE ol.order_id = $1`,
    [order_id]
  )
  return rows[0]!.oz
}

test('re-tiering an order whose total is exactly the boundary stores the upper band on every lot without an override', async () => {
  await inOrders(async (c) => {
    await setBands(c, 'Gold', BANDS.stairs)
    const { order, plain, held, bullion } = await aPurchaseOf(c, 2, 1, 2)
    assert.equal(await ouncesOf(c, order.id), 5, 'the order total is not the boundary')

    await retierPremiums(order.id, c)

    const upper = BANDS.stairs[1]!
    assert.equal((await storedOf(c, plain)).premium, upper.scrap_pct)
    assert.equal((await storedOf(c, bullion)).premium, upper.bullion_pct)
    const kept = await storedOf(c, held)
    assert.equal(kept.premium, OVERRIDE, 'a lot with an override was re-tiered')
    assert.equal(kept.premium_override, true)
  })
})

test('re-tiering an order whose total is 0.001 below the boundary stores the lower band', async () => {
  await inOrders(async (c) => {
    await setBands(c, 'Gold', BANDS.stairs)
    const { order, plain, held, bullion } = await aPurchaseOf(c, 1.999, 1, 2)
    assert.equal(await ouncesOf(c, order.id), 4.999)

    await retierPremiums(order.id, c)

    const lower = BANDS.stairs[0]!
    assert.equal((await storedOf(c, plain)).premium, lower.scrap_pct)
    assert.equal((await storedOf(c, bullion)).premium, lower.bullion_pct)
    assert.equal((await storedOf(c, held)).premium, OVERRIDE)
  })
})

test('re-tiering an order whose total is 0.001 above the boundary stores the upper band', async () => {
  await inOrders(async (c) => {
    await setBands(c, 'Gold', BANDS.stairs)
    const { order, plain, held, bullion } = await aPurchaseOf(c, 2.001, 1, 2)
    assert.equal(await ouncesOf(c, order.id), 5.001)

    await retierPremiums(order.id, c)

    const upper = BANDS.stairs[1]!
    assert.equal((await storedOf(c, plain)).premium, upper.scrap_pct)
    assert.equal((await storedOf(c, bullion)).premium, upper.bullion_pct)
    assert.equal((await storedOf(c, held)).premium, OVERRIDE)
  })
})
