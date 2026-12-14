import { test, afterAll, beforeAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { inRollback } from '#shared/testing/rollback.ts'
import * as spots from '#db/spots/repo.ts'
import * as lockView from '#db/spots/locks/repo.ts'
import * as spotLocks from '#db/orders/spot-locks/repo.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aStaleSpot, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'

beforeAll(async () => {
  assert.equal(
    new Date().getTimezoneOffset(),
    0,
    'these tests require TZ=UTC - run them with `pnpm --filter @dorado/api test`'
  )
})

afterAll(async () => {
  await pool.end()
})

test('the board lists every card in metal order and names the stale metals', async () => {
  await inRollback(
    async (c: PoolClient) => {
      await query(`UPDATE spots.current SET seen_at = now()`, [], c)
      await query(`UPDATE spots.current SET dollar_change = -3 WHERE metal_id = 'Silver'`, [], c)
      await aStaleSpot(c, 'Silver')
      const { spots: cards, paused, market_open } = await spots.board(c)
      assert.equal(typeof market_open, 'boolean')
      assert.equal(
        market_open,
        (await query<{ o: boolean }>(`SELECT spots.market_is_open() AS o`, [], c)).rows[0]!.o
      )
      assert.equal(typeof (await spots.metal('Gold', c))?.market_open, 'boolean')
      assert.equal(cards[0]?.id, 'Gold', 'the board is not in metals.metals.sort_order')
      assert.deepEqual(paused, ['Silver'])
      const silver = cards.find((s) => s.id === 'Silver')
      assert.equal(silver?.state, 'stale')
      assert.ok(silver?.bid !== null, 'a stale card stopped pricing from its last good tick')
      assert.equal(silver?.bid, silver?.last_bid)
      assert.equal(silver?.direction, 'down')
      assert.ok(silver?.last_tick_at, 'a card carries no last tick')
    },
    { lock: LOCKS.SPOTS_SETTINGS }
  )
})

test('the metal read carries its source, its state and the adjustment in force', async () => {
  await inRollback(async (c: PoolClient) => {
    await query(`UPDATE spots.current SET seen_at = now()`, [], c)
    const plain = await spots.metal('Gold', c)
    assert.equal(plain?.state, 'live')
    assert.equal(plain?.adjustment, null)
    assert.equal(plain?.mode, null)
    assert.ok(plain?.source_id, 'Gold reads no source')

    await query(
      `INSERT INTO spots.adjustments (metal_id, source_id, bid_amount, ask_amount, reason)
       VALUES ('Gold', $1, -1, 1, 'moved')`,
      [plain?.source_id],
      c
    )
    const adjusted = await spots.metal('Gold', c)
    assert.equal(adjusted?.mode, 'adjust')
    assert.equal(adjusted?.adjustment?.reason, 'moved')
    assert.equal(adjusted?.adjustment?.scope, 'Active')

    await query(`UPDATE spots.adjustments SET mode = 'freeze' WHERE metal_id = 'Gold'`, [], c)
    const frozen = await spots.metal('Gold', c)
    assert.equal(frozen?.state, 'frozen')
    assert.equal(frozen?.adjustment?.mode, 'freeze')
    assert.equal(frozen?.bid, frozen?.adjustment?.frozen_bid)

    assert.equal(await spots.metal('Not A Metal', c), undefined)
  })
})

test('the activity merges locks, adjustments and feed events newest first in a window', async () => {
  await inRollback(
    async (c: PoolClient) => {
      const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
        .withLines({ bullion_id: null, metal_id: 'Gold', content: 1, premium: 1, quantity: 1 })
        .withSpots({ bid: 10, ask: 11 })
      await spotLocks.record(order.id, 'lock', c)
      await query(
        `INSERT INTO spots.adjustments (metal_id, source_id, bid_amount, reason)
       VALUES ('Gold', 'nfusion', -1, 'moved')`,
        [],
        c
      )
      await query(`UPDATE spots.sources SET enabled = NOT enabled WHERE id = 'nfusion'`, [], c)

      const rows = await spots.activity('Gold', 7, c)
      const kinds = new Set(rows.map((r) => r.kind))
      assert.ok(kinds.has('lock'), 'the lock is missing from the activity')
      assert.ok(kinds.has('adjustment'), 'the adjustment is missing from the activity')
      assert.ok(kinds.has('source'), 'the source switch is missing from the activity')
      const switched = rows.find((r) => r.kind === 'source')?.event
      assert.ok(
        switched === 'source turned on' || switched === 'source turned off',
        `the source switch reads ${switched}`
      )
      const lock = rows.find((r) => r.kind === 'lock')
      assert.equal(lock?.reference, `PO-${order.number}`)
      assert.equal(lock?.event, 'locked')
      const times = rows.map((r) => new Date(r.at).getTime())
      assert.deepEqual(
        times,
        [...times].sort((a, b) => b - a),
        'the activity is not newest first'
      )

      await query(
        `UPDATE spots.adjustment_history SET changed_at = now() - interval '30 days'
        WHERE metal_id = 'Gold'`,
        [],
        c
      )
      assert.ok(!(await spots.activity('Gold', 7, c)).some((r) => r.kind === 'adjustment'))
    },
    { lock: LOCKS.ORDERS }
  )
})

test('the ticker lists every metal in metal order with the board direction', async () => {
  await inRollback(
    async (c: PoolClient) => {
      await query(`UPDATE spots.current SET seen_at = now()`, [], c)
      await query(`UPDATE spots.current SET dollar_change = -3 WHERE metal_id = 'Silver'`, [], c)
      await query(`UPDATE spots.current SET dollar_change = 0 WHERE metal_id = 'Gold'`, [], c)
      const rows = await spots.ticker(c)
      const { spots: cards } = await spots.board(c)
      assert.deepEqual(
        rows.map((r) => r.metal_id),
        cards.map((s) => s.id)
      )
      assert.equal(rows.find((r) => r.metal_id === 'Silver')?.direction, 'down')
      assert.equal(rows.find((r) => r.metal_id === 'Gold')?.direction, 'flat')
      for (const row of rows) {
        const card = cards.find((s) => s.id === row.metal_id)
        assert.equal(row.price, card?.bid)
        assert.equal(row.ask, card?.ask)
        assert.equal(row.direction, card?.direction)
      }
    },
    { lock: LOCKS.SPOTS_SETTINGS }
  )
})

test('an activity row names its actor by id and carries no stored name', async () => {
  await inRollback(
    async (c: PoolClient) => {
      await query(
        `INSERT INTO spots.adjustments (metal_id, source_id, bid_amount, reason)
       VALUES ('Gold', 'nfusion', -1, 'moved')`,
        [],
        c
      )
      await query(`UPDATE spots.sources SET enabled = NOT enabled WHERE id = 'nfusion'`, [], c)

      const rows = await spots.activity('Gold', 7, c)
      const adjustment = rows.find((r) => r.kind === 'adjustment')
      const source = rows.find(
        (r) =>
          r.kind === 'source' && (r.event === 'source turned on' || r.event === 'source turned off')
      )
      assert.equal(adjustment?.actor_id, TEST_ACTOR.id)
      assert.equal(source?.actor_id, TEST_ACTOR.id)
      assert.ok(
        rows.every((r) => !('actor_name' in r)),
        'an activity row still carries a stored name'
      )
    },
    { lock: LOCKS.ORDERS }
  )
})

test('the activity shows admin actions and leaves feed polls in the audit table', async () => {
  await inRollback(
    async (c: PoolClient) => {
      await query(`UPDATE spots.sources SET failed_polls = 1 WHERE id = 'nfusion'`, [], c)
      await query(
        `UPDATE spots.sources SET failed_polls = 0, last_tick_at = now() WHERE id = 'nfusion'`,
        [],
        c
      )
      await query(`UPDATE spots.sources SET enabled = NOT enabled WHERE id = 'nfusion'`, [], c)
      await query(
        `INSERT INTO rates.rate_history (field, old_value, new_value, metal_id)
         VALUES ('scrap_pct', '0.9', '0.92', 'Gold')`,
        [],
        c
      )

      const rows = await spots.activity('Gold', 7, c)
      const events = rows.map((r) => r.event)
      assert.ok(!events.includes('feed failed'), 'a failed poll reached the activity feed')
      assert.ok(!events.includes('feed recovered'), 'a recovery reached the activity feed')
      assert.ok(!events.includes('feed started'), 'a first tick reached the activity feed')
      assert.ok(
        events.includes('source turned on') || events.includes('source turned off'),
        'an admin switching a source left the activity feed'
      )
      const rate = rows.find((r) => r.kind === 'rate')
      assert.equal(rate?.event, 'rate changed', 'a rate change is missing from the activity')
      assert.equal(rate?.field, 'scrap_pct')
      assert.equal(rate?.new_value, '0.92')

      const { rows: kept } = await query<{ kind: string }>(
        `SELECT kind FROM spots.source_events
          WHERE source_id = 'nfusion' AND kind IN ('tick_failed', 'recovered')`,
        [],
        c
      )
      assert.equal(kept.length, 2, 'the poll events left the audit table')
    },
    { lock: LOCKS.ORDERS }
  )
})

test('the metal read says per range whether candles exist and their first and last time', async () => {
  await inRollback(async (c: PoolClient) => {
    await query(`DELETE FROM spots.candles WHERE metal_id = 'Gold'`, [], c)
    await query(
      `INSERT INTO spots.candles (source_id, metal_id, interval, bucket_start, open, high, low, close, ticks)
       SELECT r.source_id, 'Gold', '1m', at, 1, 1, 1, 1, 1
         FROM spots.resolved r,
              (VALUES (timestamptz '2026-12-10 14:00Z'), (timestamptz '2026-12-10 15:30Z')) v(at)
        WHERE r.metal_id = 'Gold'`,
      [],
      c
    )
    const gold = await spots.metal('Gold', c)
    assert.deepEqual(
      gold?.ranges.map((r) => r.range),
      ['1D', '1W', '1M', '1Y']
    )
    const day = gold?.ranges.find((r) => r.range === '1D')
    assert.equal(day?.has_data, true)
    assert.equal(Date.parse(day?.first_at ?? ''), Date.parse('2026-12-10T14:00:00Z'))
    assert.equal(Date.parse(day?.last_at ?? ''), Date.parse('2026-12-10T15:30:00Z'))
    for (const range of gold?.ranges.filter((r) => r.range !== '1D') ?? []) {
      assert.equal(range.has_data, false, `${range.range} has no candles and read as having some`)
      assert.equal(range.first_at, null)
      assert.equal(range.last_at, null)
    }
  })
})

test('the metal read counts the locks the lock view calls active, per metal', async () => {
  await inRollback(
    async (c: PoolClient) => {
      const activeOf = async (metal: string) =>
        (await lockView.page({ metal, status: 'active', page: 1 }, null, c)).total
      const read = async (metal: string) => (await spots.metal(metal, c))?.active_locks

      const gold = await activeOf('Gold')
      const silver = await activeOf('Silver')
      assert.equal(await read('Gold'), gold, 'active_locks is not the lock view active total')
      assert.equal(await read('Silver'), silver)

      const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
        .withLines({ bullion_id: null, metal_id: 'Gold', content: 2.5, premium: 1, quantity: 1 })
        .withSpots({ bid: 1234.5, ask: 1245.5 })
      await query('UPDATE orders.orders SET spots_locked = true WHERE id = $1', [order.id], c)
      await spotLocks.record(order.id, 'lock', c)
      assert.equal(await read('Gold'), gold + 1)
      assert.equal(await read('Silver'), silver, 'a Gold lock was counted on Silver')

      await spotLocks.record(order.id, 'unlock', c)
      assert.equal(await read('Gold'), gold, 'an unlocked lock still counts as active')
    },
    { lock: LOCKS.ORDERS }
  )
})
