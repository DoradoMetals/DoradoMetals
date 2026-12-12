import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { inRollback } from '#shared/testing/rollback.ts'
import * as candles from '#db/spots/candles/repo.ts'

afterAll(async () => {
  await pool.end()
})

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

test('the sparkline buckets a day of minute candles to the point budget in SQL', async () => {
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
      'a candle older than the card period reached the sparkline'
    )
    const times = gold.points.map((point) => Date.parse(point.bucket_start))
    assert.deepEqual(
      times,
      [...times].sort((a, b) => a - b),
      'the points are not oldest first'
    )
  })
})

test('a metal with no candles reads an empty sparkline, not a missing one', async () => {
  await inRollback(async (c: PoolClient) => {
    await query(`DELETE FROM spots.candles`, [], c)
    const lines = await candles.sparklines(48, c)
    assert.ok(lines.length > 0, 'every metal lost its sparkline row')
    assert.ok(lines.every((line) => line.points.length === 0))
  })
})
