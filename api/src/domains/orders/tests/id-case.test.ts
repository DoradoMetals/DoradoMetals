import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, asAdmin } from '#shared/testing/session.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { aUser, anOrder, aProduct } from '#shared/testing/builders/index.ts'
import * as orderLots from '#db/orders/lots/repo.ts'
import * as refiningOrdersRepo from '#db/refining/orders/repo.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inOrders = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.SCRAP_SWEEP, LOCKS.ORDERS] })

const mixedCase = (id: string): string =>
  [...id].map((ch, at) => (at % 2 === 0 ? ch.toUpperCase() : ch)).join('')

async function aPurchaseWithABullionLine(c: PoolClient) {
  const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
    .withBullion(await aProduct(c), 2, { premium: 12.5 })
    .withSpots()
  return { order, line: order.lots[0]! }
}

test('PATCH /api/orders/lots/:id answers 200 with the row when the id is in upper case', async () => {
  await inOrders(async (c) => {
    const { line } = await aPurchaseWithABullionLine(c)
    const upper = line.id.toUpperCase()
    assert.notEqual(upper, line.id, 'the fixture id has no letter to change')

    await asAdmin(TEST_ACTOR, async () => {
      const res = await request(app).patch(`/api/orders/lots/${upper}`).send({ quantity: 7 })

      assert.equal(res.status, 200, `answered ${res.status}: ${res.text}`)
      assert.equal(res.body.id, line.id, 'the row came back under another id')
      assert.equal(res.body.lot_id, line.lot_id)
      const { rows } = await c.query(`SELECT quantity FROM inventory.lots WHERE id = $1`, [
        line.lot_id,
      ])
      assert.equal(Number(rows[0].quantity), 7, 'the quantity was not written')
    })
  })
})

test('PATCH /api/orders/lots/:id answers 200 with the row when the id is in mixed case', async () => {
  await inOrders(async (c) => {
    const { line } = await aPurchaseWithABullionLine(c)
    const mixed = mixedCase(line.id)
    assert.notEqual(mixed, line.id, 'the fixture id has no letter to change')

    await asAdmin(TEST_ACTOR, async () => {
      const res = await request(app).patch(`/api/orders/lots/${mixed}`).send({ quantity: 3 })

      assert.equal(res.status, 200, `answered ${res.status}: ${res.text}`)
      assert.equal(res.body.id, line.id)
    })
  })
})

test('PATCH /api/orders/lots/:id answers 404 for a well-formed id that names no lot', async () => {
  await inOrders(async (c) => {
    const { line } = await aPurchaseWithABullionLine(c)
    const { rows } = await c.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)

    await asAdmin(TEST_ACTOR, async () => {
      const res = await request(app)
        .patch(`/api/orders/lots/${rows[0]!.id.toUpperCase()}`)
        .send({ quantity: 3 })

      assert.equal(res.status, 404, `answered ${res.status}: ${res.text}`)
      const kept = await c.query(`SELECT quantity FROM inventory.lots WHERE id = $1`, [line.lot_id])
      assert.notEqual(Number(kept.rows[0].quantity), 3, 'a lot of the order was written')
    })
  })
})

test('POST /api/orders/:id/lots assigns a stock lot named in upper case', async () => {
  await inOrders(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'sale' })
    const {
      rows: [stock],
    } = await c.query<{ id: string }>(
      `INSERT INTO inventory.lots (metal_id, pre_melt, purity, quantity, unit)
       SELECT id, 3, 0.999, 1, 't oz' FROM metals.metals ORDER BY id LIMIT 1
       RETURNING id`
    )
    const upper = stock!.id.toUpperCase()
    assert.notEqual(upper, stock!.id, 'the fixture id has no letter to change')

    await asAdmin(TEST_ACTOR, async () => {
      const res = await request(app).post(`/api/orders/${order.id}/lots`).send({ lot_id: upper })

      assert.equal(res.status, 201, `answered ${res.status}: ${res.text}`)
      const { rows: edges } = await c.query(
        `SELECT lot_id FROM inventory.lot_sources WHERE source_lot_id = $1 AND kind = 'sale'`,
        [stock!.id]
      )
      assert.equal(edges.length, 1, 'no sale edge was written')
      assert.equal(edges[0].lot_id, res.body.lot_id)
    })
  })
})

async function aBatchedLine(c: PoolClient, order_id: string) {
  const {
    rows: [metal],
  } = await c.query(`SELECT id FROM metals.metals ORDER BY id LIMIT 1`)
  const {
    rows: [refiner],
  } = await c.query(`SELECT id FROM refiners.refiners ORDER BY id LIMIT 1`)
  const {
    rows: [lot],
  } = await c.query(
    `INSERT INTO inventory.lots
       (metal_id, pre_melt, purity, quantity, unit,
        declared_pre_melt, declared_purity, declared_unit)
     VALUES ($1, 10, 0.9, 1, 't oz', 10, 0.9, 't oz')
     RETURNING id`,
    [metal.id]
  )
  const link = await orderLots.link(order_id, lot.id, c)
  const refiningOrder = await refiningOrdersRepo.create(
    { refiner_id: refiner.id, direction: 'sell' },
    c
  )
  await c.query(`UPDATE refining.orders SET sent_at = now() WHERE id = $1`, [refiningOrder.id])
  const {
    rows: [refinerLot],
  } = await c.query(
    `INSERT INTO inventory.lots (metal_id, pre_melt, post_melt, purity, quantity, unit)
     VALUES ($1, 10, 9.8, 0.995, 1, 't oz') RETURNING id`,
    [metal.id]
  )
  await c.query(`INSERT INTO refining.lots (refining_order_id, lot_id) VALUES ($1, $2)`, [
    refiningOrder.id,
    refinerLot.id,
  ])
  await c.query(
    `INSERT INTO inventory.lot_sources (lot_id, source_lot_id, kind) VALUES ($1, $2, 'batch')`,
    [refinerLot.id, lot.id]
  )
  return { link_id: link.id, lot_id: lot.id as string }
}

test('POST /api/orders/:id/adopt_assay finds a line named by an id in upper case', async () => {
  await inOrders(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
    const line = await aBatchedLine(c, order.id)
    const upper = line.link_id.toUpperCase()
    assert.notEqual(upper, line.link_id, 'the fixture id has no letter to change')

    await asAdmin(TEST_ACTOR, async () => {
      const res = await request(app)
        .post(`/api/orders/${order.id}/adopt_assay`)
        .send({ combine: false, lots: [{ id: upper, figures: { post_melt: 8.8, purity: 0.92 } }] })

      assert.equal(res.status, 200, `answered ${res.status}: ${res.text}`)
      const { rows } = await c.query(`SELECT post_melt FROM inventory.lots WHERE id = $1`, [
        line.lot_id,
      ])
      assert.equal(Number(rows[0].post_melt), 8.8, 'the confirmed figure was not written')
    })
  })
})
