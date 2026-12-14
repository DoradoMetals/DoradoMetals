import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { rollbackIn } from '#shared/testing/rollback.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import * as activeSources from '#db/spots/active-sources/repo.ts'
import * as sources from '#db/spots/sources/repo.ts'
import * as ticks from '#db/spots/ticks/repo.ts'

afterAll(async () => {
  await pool.end()
})

// The locks of service.test.ts: a sources row lock vs add_tick_partitions' lock on spots.sources.
const inRollback = rollbackIn({ lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS] })

const MIGRATIONS = new URL('../../../../../migrations/', import.meta.url)
const read = (name: string): string => fs.readFileSync(new URL(name, MIGRATIONS), 'utf8')

// The retired ids come from 277's INSERT, so no live file spells them.
const SEED = /INSERT INTO spots\.sources[\s\S]*?;/.exec(
  read('277_sources_name_their_error_and_the_market_its_hours.sql')
)![0]
const RETIRED = [...SEED.matchAll(/\('([a-z]+)'/g)].map((m) => m[1]!)

function migration310(): string {
  const name = fs.readdirSync(MIGRATIONS).find((f) => f.startsWith('310_'))
  assert.ok(name, 'migration 310, the one that deletes the two placeholder sources, does not exist')
  return read(name)
}

// 277's own statement: the two rows come back on a database that has lost them.
const reseed = async (c: PoolClient): Promise<void> => {
  await c.query(SEED)
}

const ids = async (c: PoolClient): Promise<string[]> =>
  (
    await query<{ id: string }>(
      `SELECT id FROM spots.sources ORDER BY sort_order ASC, id ASC`,
      [],
      c
    )
  ).rows.map((r) => r.id)

// An admin's toggle on and off: the trigger logs `enabled`, then `disabled`.
const toggled = async (c: PoolClient, id: string): Promise<void> => {
  await sources.update(id, { enabled: true }, c)
  await sources.update(id, { enabled: false }, c)
}

type EventRow = { id: string; source_id: string; kind: string }

const eventsNaming = async (c: PoolClient, named: string[]): Promise<EventRow[]> =>
  (
    await query<EventRow>(
      `SELECT id, source_id, kind FROM spots.source_events
        WHERE source_id = ANY($1::text[]) ORDER BY id`,
      [named],
      c
    )
  ).rows

const eventsOutside = async (c: PoolClient, named: string[]): Promise<EventRow[]> =>
  (
    await query<EventRow>(
      `SELECT id, source_id, kind FROM spots.source_events
        WHERE source_id <> ALL($1::text[]) ORDER BY id`,
      [named],
      c
    )
  ).rows

// ticks is partitioned: a row lives in a monthly child, never in the parent
const tickNaming = async (c: PoolClient, id: string): Promise<void> => {
  await ticks.addPartitions(c)
  await query(
    `INSERT INTO spots.ticks (source_id, metal_id, at, bid, ask) VALUES ($1, 'Gold', now(), 1, 2)`,
    [id],
    c
  )
}

const NAMING: [string, (c: PoolClient, id: string) => Promise<void>][] = [
  [
    'spots.current',
    async (c, id) => {
      await query(
        `INSERT INTO spots.current (source_id, metal_id, bid, ask, at, seen_at)
         VALUES ($1, 'Gold', 1, 2, now(), now())`,
        [id],
        c
      )
    },
  ],
  [
    'spots.active_sources',
    async (c, id) => {
      await activeSources.set('Gold', id, c)
    },
  ],
  ['spots.ticks', tickNaming],
  [
    'spots.adjustment_history',
    async (c, id) => {
      await query(
        `INSERT INTO spots.adjustment_history (metal_id, source_id, field, old_value, new_value)
         VALUES ('Gold', $1, 'bid_amount', '0', '1')`,
        [id],
        c
      )
    },
  ],
]

async function assertRefused(
  c: PoolClient,
  id: string,
  table: string,
  { withEvents = false }: { withEvents?: boolean } = {}
): Promise<void> {
  const sql = migration310()
  if (withEvents) await toggled(c, id)
  const before = await ids(c)
  const events = await eventsNaming(c, [id])
  assert.equal(events.length, withEvents ? 2 : 0, `the test logged the wrong events for ${id}`)
  await c.query('SAVEPOINT before_310')
  await assert.rejects(
    () => c.query(sql),
    (err: { code?: string; message: string }) => {
      assert.notEqual(
        err.code,
        '23503',
        'the foreign key refused the delete; the migration did not check first'
      )
      assert.match(err.message, new RegExp(id), 'the refusal does not name the source it found')
      assert.ok(err.message.includes(table), `the refusal does not name ${table}`)
      return true
    },
    `the migration ran although ${table} names ${id}`
  )
  await c.query('ROLLBACK TO SAVEPOINT before_310')
  assert.deepEqual(await ids(c), before, 'a refused migration still deleted a source')
  assert.deepEqual(await eventsNaming(c, [id]), events, 'a refused migration changed the event log')
}

test('there are two retired sources and migration 277 seeded both', () => {
  assert.equal(RETIRED.length, 2, '277 no longer seeds exactly two sources')
})

test('310 deletes the two retired sources and no other, and a second run changes nothing', async () => {
  await inRollback(async (c: PoolClient) => {
    await reseed(c)
    await query(
      `INSERT INTO spots.sources (id, enabled, sort_order) VALUES ('zz-feed', true, 903)`,
      [],
      c
    )
    // a disabled, never ticked, non-default source shaped like the retired ones must stay
    await query(
      `INSERT INTO spots.sources (id, enabled, sort_order) VALUES ('zz-off', false, 904)`,
      [],
      c
    )
    // rows that name a source that stays must not stop it
    await activeSources.set('Gold', 'nfusion', c)
    // history of another field, whose value equals a retired id, is not an active-source switch
    await query(
      `INSERT INTO spots.adjustment_history (metal_id, source_id, field, old_value, new_value)
       VALUES ('Gold', 'nfusion', 'reason', NULL, $1)`,
      [RETIRED[0]],
      c
    )
    const before = await ids(c)
    for (const id of RETIRED) assert.ok(before.includes(id), `the test did not seed ${id}`)

    await c.query(migration310())
    const after = await ids(c)
    assert.deepEqual(
      after,
      before.filter((id) => !RETIRED.includes(id)),
      'the migration did not delete exactly the retired sources'
    )
    assert.ok(['nfusion', 'zz-feed', 'zz-off'].every((id) => after.includes(id)))

    await c.query(migration310())
    assert.deepEqual(await ids(c), after, 'a second run changed the table')
  })
})

test('310 takes the event log of a retired source with it and leaves every other log alone', async () => {
  await inRollback(async (c: PoolClient) => {
    await reseed(c)
    await query(
      `INSERT INTO spots.sources (id, enabled, sort_order) VALUES ('zz-feed', true, 903)`,
      [],
      c
    )
    for (const id of RETIRED) await toggled(c, id)
    await query(
      `INSERT INTO spots.source_events (source_id, kind)
       VALUES ('nfusion', 'enabled'), ('zz-feed', 'disabled')`,
      [],
      c
    )
    const logged = await eventsNaming(c, RETIRED)
    assert.equal(logged.length, 4, 'the test did not log two events for each retired source')
    const others = await eventsOutside(c, RETIRED)
    for (const id of ['nfusion', 'zz-feed']) {
      assert.ok(
        others.some((e) => e.source_id === id),
        `the test did not log an event for ${id}`
      )
    }

    await c.query(migration310())
    assert.deepEqual(await eventsNaming(c, RETIRED), [], 'a retired source left its events behind')
    assert.deepEqual(
      await eventsOutside(c, RETIRED),
      others,
      'another source lost or gained an event'
    )
    const after = await ids(c)
    for (const id of RETIRED) assert.ok(!after.includes(id), `${id} is still there`)

    await c.query(migration310())
    assert.deepEqual(await eventsOutside(c, RETIRED), others, 'a second run changed the events')
    assert.deepEqual(await ids(c), after, 'a second run changed the sources')
  })
})

for (const id of RETIRED) {
  for (const [table, write] of NAMING) {
    test(`310 refuses and deletes nothing when ${table} names ${id}`, async () => {
      await inRollback(async (c: PoolClient) => {
        await reseed(c)
        await write(c, id)
        await assertRefused(c, id, table)
      })
    })
  }
}

for (const id of RETIRED) {
  test(`310 keeps the event log of ${id} when it refuses for another table`, async () => {
    await inRollback(async (c: PoolClient) => {
      await reseed(c)
      await tickNaming(c, id)
      await assertRefused(c, id, 'spots.ticks', { withEvents: true })
    })
  })
}

for (const id of RETIRED) {
  test(`310 refuses when only the history of an active-source switch names ${id}`, async () => {
    await inRollback(async (c: PoolClient) => {
      await reseed(c)
      await activeSources.set('Gold', id, c)
      await activeSources.clear('Gold', c)
      const live = await query<{ n: number }>(
        `SELECT count(*)::int AS n FROM spots.active_sources WHERE source_id = $1`,
        [id],
        c
      )
      assert.equal(live.rows[0]!.n, 0, 'an active_sources row still names the source')
      const kept = await query<{ n: number }>(
        `SELECT count(*)::int AS n FROM spots.adjustment_history
          WHERE field = 'active_source' AND source_id IS NULL AND $1 IN (old_value, new_value)`,
        [id],
        c
      )
      assert.equal(kept.rows[0]!.n, 2, 'the switch and the clear left no history')
      await assertRefused(c, id, 'spots.adjustment_history')
    })
  })

  for (const column of ['old_value', 'new_value']) {
    test(`310 refuses when ${column} of an active-source history row names ${id}`, async () => {
      await inRollback(async (c: PoolClient) => {
        await reseed(c)
        await query(
          `INSERT INTO spots.adjustment_history (metal_id, source_id, field, ${column})
           VALUES ('Gold', NULL, 'active_source', $1)`,
          [id],
          c
        )
        await assertRefused(c, id, 'spots.adjustment_history')
      })
    })
  }
}

test('310 refuses for a table it was not told about: any foreign key to spots.sources counts', async () => {
  await inRollback(async (c: PoolClient) => {
    await c.query(
      `CREATE TABLE spots.zz_probe (source_id text NOT NULL REFERENCES spots.sources(id))`
    )
    await reseed(c)
    await query(`INSERT INTO spots.zz_probe (source_id) VALUES ($1)`, [RETIRED[1]], c)
    await assertRefused(c, RETIRED[1]!, 'spots.zz_probe')
  })
})
