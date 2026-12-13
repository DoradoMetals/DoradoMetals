import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { inRollback } from '#shared/testing/rollback.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import * as candles from '#db/spots/candles/repo.ts'

afterAll(async () => {
  await pool.end()
})

// These tests delete and seed spots.candles. The spots service tests write the
// same rows (the minute upsert, then the hour and day roll-ups) holding these
// two locks; without them the two files can deadlock on candle rows.
const SPOTS_WRITERS = { lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS] }

const seedDay = async (c: PoolClient) => {
  await query(`DELETE FROM spots.candles WHERE metal_id = 'Gold'`, [], c)
  await query(
    `INSERT INTO spots.candles (source_id, metal_id, interval, bucket_start, open, high, low, close, ticks)
     SELECT r.source_id, 'Gold', '1m',
            date_trunc('minute', now()) - make_interval(mins => age),
            1439 - age, 1439 - age, 1439 - age, 1439 - age, 1
       FROM spots.resolved r, generate_series(0, 1439) AS age
      WHERE r.metal_id = 'Gold'
     UNION ALL
     SELECT r.source_id, 'Gold', '1m', date_trunc('minute', now()) - interval '2 days',
            99999, 99999, 99999, 99999, 1
       FROM spots.resolved r
      WHERE r.metal_id = 'Gold'`,
    [],
    c
  )
}

test('the sparkline buckets the newest 1440 minute candles to the point budget in SQL', async () => {
  await inRollback(async (c: PoolClient) => {
    await seedDay(c)
    const lines = await candles.sparklines(48, c)
    const gold = lines.find((line) => line.metal_id === 'Gold')
    assert.ok(gold, 'Gold has no sparkline')
    assert.equal(gold.points.length, 48, 'the day was not bucketed to 48 points')
    assert.deepEqual(
      gold.points.map((point) => point.close),
      Array.from({ length: 48 }, (_, i) => i * 30 + 29),
      'a bucket did not carry the close of its last candle'
    )
    assert.ok(
      !gold.points.some((point) => point.close === 99999),
      'a candle outside the newest 1440 reached the sparkline'
    )
    const times = gold.points.map((point) => Date.parse(point.bucket_start))
    assert.deepEqual(
      times,
      [...times].sort((a, b) => a - b),
      'the points are not oldest first'
    )
  }, SPOTS_WRITERS)
})

test('a metal with no candles reads an empty sparkline, not a missing one', async () => {
  await inRollback(async (c: PoolClient) => {
    await query(`DELETE FROM spots.candles`, [], c)
    const lines = await candles.sparklines(48, c)
    assert.ok(lines.length > 0, 'every metal lost its sparkline row')
    assert.ok(lines.every((line) => line.points.length === 0))
  }, SPOTS_WRITERS)
})

// Seeds one-minute candles for a metal on its resolved source. `at` is a SQL
// timestamp expression, `ages` a SQL series of minutes before it; close is
// `closeExpr` (may use `age`).
const seed = async (
  c: PoolClient,
  metal: string,
  at: string,
  ages: string,
  closeExpr = '100 + age'
) => {
  await query(
    `INSERT INTO spots.candles (source_id, metal_id, interval, bucket_start, open, high, low, close, ticks)
     SELECT r.source_id, r.metal_id, '1m',
            date_trunc('minute', ${at}) - make_interval(mins => age),
            ${closeExpr}, ${closeExpr}, ${closeExpr}, ${closeExpr}, 1
       FROM spots.resolved r, generate_series(${ages}) AS age
      WHERE r.metal_id = $1`,
    [metal],
    c
  )
}

const goldPoints = async (c: PoolClient) => {
  const lines = await candles.sparklines(48, c)
  const gold = lines.find((line) => line.metal_id === 'Gold')
  assert.ok(gold, 'Gold has no sparkline')
  return gold.points
}

test('a weekend gap does not thin the line: both clusters of candles draw', async () => {
  await inRollback(async (c: PoolClient) => {
    await query(`DELETE FROM spots.candles`, [], c)
    // 100 candles three days back (closes 1000..1099, oldest first) and 24
    // today (2000..2023): n = 124, so ceil(124 / 48) = 3 candles a slot and
    // the newest of each slot is rank 2, 5, .. 122, then 123 alone.
    await seed(c, 'Gold', `now() - interval '3 days'`, '0, 99', '1000 + 99 - age')
    await seed(c, 'Gold', 'now()', '0, 23', '2000 + 23 - age')
    const points = await goldPoints(c)
    const ranks = [...Array.from({ length: 41 }, (_, i) => 3 * i + 2), 123]
    assert.deepEqual(
      points.map((point) => point.close),
      ranks.map((rank) => (rank < 100 ? 1000 + rank : 2000 + rank - 100)),
      'the slots are not floor(rank / ceil(n / 48)) over both clusters'
    )
    const times = points.map((point) => Date.parse(point.bucket_start))
    for (let i = 1; i < times.length; i++) {
      assert.ok(times[i] > times[i - 1], 'bucket_start is not strictly ascending')
    }
  }, SPOTS_WRITERS)
})

test('more than 1440 candles: only the newest 1440 count, per metal', async () => {
  await inRollback(async (c: PoolClient) => {
    await query(`DELETE FROM spots.candles`, [], c)
    // 1500 candles two minutes apart (closes 0..1499, oldest first): the
    // newest 1440 span two wall-clock days, so a time window reads fewer.
    // Silver gets the same, so a LIMIT shared across metals is caught.
    for (const metal of ['Gold', 'Silver']) {
      await seed(c, metal, 'now()', '0, 2998, 2', '(2998 - age) / 2')
    }
    const lines = await candles.sparklines(48, c)
    // ranks 60..1499 kept; ceil(1440 / 48) = 30 a slot; newest of each.
    const expected = Array.from({ length: 48 }, (_, i) => 60 + 30 * i + 29)
    for (const metal of ['Gold', 'Silver']) {
      const line = lines.find((l) => l.metal_id === metal)
      assert.ok(line, `${metal} has no sparkline`)
      assert.deepEqual(
        line.points.map((point) => point.close),
        expected,
        `${metal} did not read the newest 1440 candles in 48 slots`
      )
    }
  }, SPOTS_WRITERS)
})

test('one candle reads one point, two read two, none read an empty list', async () => {
  await inRollback(async (c: PoolClient) => {
    await query(`DELETE FROM spots.candles`, [], c)
    assert.deepEqual(await goldPoints(c), [])
    await seed(c, 'Gold', 'now()', '0, 0')
    assert.equal((await goldPoints(c)).length, 1)
    await query(`DELETE FROM spots.candles`, [], c)
    await seed(c, 'Gold', 'now()', '0, 1', '100 - age')
    const two = await goldPoints(c)
    assert.equal(two.length, 2)
    assert.equal(two[1].close, 100, 'the newest point is not the newest candle')
  }, SPOTS_WRITERS)
})

test('metals read in metals.metals.sort_order', async () => {
  await inRollback(async (c: PoolClient) => {
    await query(`DELETE FROM spots.candles`, [], c)
    await query(`UPDATE metals.metals SET sort_order = 100 - sort_order`, [], c)
    const lines = await candles.sparklines(48, c)
    const expected = (
      await query<{ id: string }>(
        `SELECT m.id FROM metals.metals m JOIN spots.resolved r ON r.metal_id = m.id
          ORDER BY m.sort_order, m.id`,
        [],
        c
      )
    ).rows.map((row) => row.id)
    assert.ok(expected.length > 1)
    assert.deepEqual(
      lines.map((line) => line.metal_id),
      expected
    )
  }, SPOTS_WRITERS)
})
