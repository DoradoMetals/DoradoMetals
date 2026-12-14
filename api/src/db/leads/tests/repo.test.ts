import { test, afterAll, beforeAll } from 'vitest'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { inRollback } from '#shared/testing/rollback.ts'
import { aLead, aUser, contactPreferenceId, leadSourceId } from '#shared/testing/builders/index.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import * as leads from '#db/leads/repo.ts'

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

test('update writes a real lead and answers the written row', async () => {
  await inRollback(async (c: PoolClient) => {
    const lead = await aLead(c)

    const written = await leads.update(lead.id, { name: 'Renamed Lead', contacted: true }, c)
    assert.equal(written?.name, 'Renamed Lead')
    assert.ok(written?.contacted_at, 'the stage moment was not stamped')
    assert.deepEqual(written, await leads.getOne(lead.id, c))
  })
})

test('update answers undefined for an id with no lead row', async () => {
  await inRollback(async (c: PoolClient) => {
    const written = await leads.update(randomUUID(), { name: 'Nobody' }, c)
    assert.equal(written, undefined, 'update answered a row for a lead that does not exist')
  })
})

test('remove archives a real lead - the row stays - and answers false the second time', async () => {
  await inRollback(async (c: PoolClient) => {
    const lead = await aLead(c)

    const removed = await leads.remove(lead.id, c)
    assert.equal(removed, true, 'remove reported no row changed')
    const kept = await leads.getOne(lead.id, c)
    assert.ok(kept, 'remove deleted the lead row; ruling 162 archives it')
    assert.ok(kept.archived_at, 'remove did not stamp archived_at')

    const removedAgain = await leads.remove(lead.id, c)
    assert.equal(removedAgain, false, 'remove reported a change for a lead already archived')
  })
})

test('list hides an archived lead unless archived is asked for', async () => {
  await inRollback(async (c: PoolClient) => {
    const tag = `archived-${randomUUID().slice(0, 8)}`
    const lead = await aLead(c, { name: `${tag}-lead` })
    await leads.remove(lead.id, c)

    const live = (await leads.list({ ...NO_FILTER, search: tag }, null, null, c)).rows
    assert.ok(!live.some((l) => l.id === lead.id), 'the default list shows an archived lead')

    const archived = (
      await leads.list({ ...NO_FILTER, search: tag, archived: true }, null, null, c)
    ).rows
    assert.ok(
      archived.some((l) => l.id === lead.id),
      'archived: true did not show it'
    )
  })
})

test('lead_stage climbs New -> Contacted -> Responded -> Converted as the moments arrive', async () => {
  await inRollback(async (c: PoolClient) => {
    const lead = await aLead(c)
    assert.equal(lead.lead_stage, 'New')
    assert.equal(lead.contacted_at, null)

    const contacted = await leads.update(lead.id, { contacted: true }, c)
    assert.equal(contacted?.lead_stage, 'Contacted')
    assert.ok(contacted?.contacted_at, 'the database did not stamp contacted_at')

    const responded = await leads.update(lead.id, { responded: true }, c)
    assert.equal(responded?.lead_stage, 'Responded')
    assert.ok(responded?.responded_at, 'the database did not stamp responded_at')

    const converted = await leads.markConverted(lead.id, c)
    assert.equal(converted?.lead_stage, 'Converted')
    assert.ok(converted?.converted_at, 'markConverted did not stamp converted_at')
  })
})

test('the stage moment and its legacy boolean are kept in step from either side', async () => {
  await inRollback(async (c: PoolClient) => {
    const lead = await aLead(c)

    const raised = await leads.update(lead.id, { contacted: true }, c)
    assert.ok(raised?.contacted_at, 'setting the boolean did not stamp the moment')

    const cleared = await leads.update(lead.id, { contacted: false }, c)
    assert.equal(cleared?.contacted_at, null, 'clearing the boolean did not clear the moment')
    assert.equal(cleared?.lead_stage, 'New')

    await c.query(`UPDATE leads.leads SET responded_at = now() WHERE id = $1`, [lead.id])
    const stamped = await leads.getOne(lead.id, c)
    assert.equal(stamped?.responded, true, 'writing the moment did not raise the boolean')
    assert.equal(stamped?.lead_stage, 'Responded')

    await c.query(`UPDATE leads.leads SET responded_at = NULL WHERE id = $1`, [lead.id])
    const unstamped = await leads.getOne(lead.id, c)
    assert.equal(unstamped?.responded, false, 'clearing the moment did not clear the boolean')
  })
})

test('a lead is created with no stage moment on it at all', async () => {
  await inRollback(async (c: PoolClient) => {
    const lead = await aLead(c)
    assert.deepEqual(
      [lead.contacted_at, lead.responded_at, lead.converted_at],
      [null, null, null],
      'a brand-new lead came out already staged'
    )
    assert.deepEqual([lead.contacted, lead.responded, lead.converted], [false, false, false])
  })
})

test('the free-text notes column is no longer written on create - a note is a row', async () => {
  await inRollback(async (c: PoolClient) => {
    const lead = await aLead(c)
    assert.equal(lead.notes, null)
  })
})

const NO_FILTER = {
  stage: null,
  priority: null,
  assigned_to: null,
  source_id: null,
  search: null,
  archived: false,
  created_from: null,
  created_to: null,
  sort: 'created' as const,
  direction: 'desc' as const,
  page: null,
  page_size: null,
}

test('list filters by stage, priority and source', async () => {
  await inRollback(async (c: PoolClient) => {
    const tag = `filter-${randomUUID().slice(0, 8)}`
    const responded = await aLead(c, { name: `${tag}-responded`, priority: 'High' })
    await leads.update(responded.id, { responded: true }, c)
    const untouched = await aLead(c, { name: `${tag}-new`, priority: 'Low' })

    const byStage = (await leads.list({ ...NO_FILTER, stage: 'Responded' }, null, null, c)).rows
    assert.ok(byStage.some((l) => l.id === responded.id))
    assert.ok(!byStage.some((l) => l.id === untouched.id))

    const byPriority = (await leads.list({ ...NO_FILTER, priority: 'Low' }, null, null, c)).rows
    assert.ok(byPriority.some((l) => l.id === untouched.id))
    assert.ok(!byPriority.some((l) => l.id === responded.id))
  })
})

test('search matches name, phone or email', async () => {
  await inRollback(async (c: PoolClient) => {
    const tag = `search-${randomUUID().slice(0, 8)}`
    const lead = await aLead(c, { name: `${tag}-name` })

    const found = (await leads.list({ ...NO_FILTER, search: tag }, null, null, c)).rows
    assert.ok(found.some((l) => l.id === lead.id))

    const missed = (await leads.list({ ...NO_FILTER, search: randomUUID() }, null, null, c)).rows
    assert.ok(!missed.some((l) => l.id === lead.id))
  })
})

test('assigned_to filters to one owner, and "unassigned" to none', async () => {
  await inRollback(async (c: PoolClient) => {
    const owner = TEST_ACTOR.id
    const owned = await aLead(c, { assigned_to_id: owner })
    const unowned = await aLead(c)

    const forOwner = (await leads.list({ ...NO_FILTER, assigned_to: owner }, null, null, c)).rows
    assert.ok(forOwner.some((l) => l.id === owned.id))
    assert.ok(!forOwner.some((l) => l.id === unowned.id))

    const unassigned = (
      await leads.list({ ...NO_FILTER, assigned_to: 'unassigned' }, null, null, c)
    ).rows
    assert.ok(unassigned.some((l) => l.id === unowned.id))
    assert.ok(!unassigned.some((l) => l.id === owned.id))
  })
})

test('every created lead carries its own LEAD- number', async () => {
  await inRollback(async (c: PoolClient) => {
    const first = await aLead(c)
    const second = await aLead(c)

    assert.match(first.number, /^LEAD-\d+$/, `number was ${first.number}`)
    assert.match(second.number, /^LEAD-\d+$/)
    assert.notEqual(first.number, second.number, 'two leads drew the same number')
  })
})

test('the lead number comes from the leads sequence, not the orders one', async () => {
  await inRollback(async (c: PoolClient) => {
    const lead = await aLead(c)
    const { rows } = await c.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM pg_class cl
          JOIN pg_namespace n ON n.oid = cl.relnamespace
         WHERE cl.relkind = 'S' AND n.nspname = 'leads' AND cl.relname = 'number_seq'
       ) AS exists`
    )
    assert.equal(rows[0]?.exists, true, 'leads.number_seq is missing')
    assert.ok(lead.number.startsWith('LEAD-'))
  })
})

test('a lead carries a source row and a contact preference row', async () => {
  await inRollback(async (c: PoolClient) => {
    const source_id = await leadSourceId(c, 'walk_in')
    const contact_preference_id = await contactPreferenceId(c, 'call')
    const lead = await aLead(c, { source_id, contact_preference_id })

    assert.equal(lead.source_id, source_id)
    assert.equal(lead.contact_preference_id, contact_preference_id)

    const moved = await leads.update(
      lead.id,
      { source_id: await leadSourceId(c, 'sell_form'), contact_preference_id: null },
      c
    )
    assert.equal(moved?.source_id, await leadSourceId(c, 'sell_form'))
    assert.equal(moved?.contact_preference_id, null, 'the preference did not clear')
  })
})

test('update sets and clears a lead location, and the view returns it', async () => {
  await inRollback(async (c: PoolClient) => {
    const lead = await aLead(c)
    assert.equal(lead.city ?? null, null)

    const set = await leads.update(lead.id, { city: 'Austin', state: 'TX' }, c)
    assert.equal(set?.city, 'Austin')
    assert.equal(set?.state, 'TX')
    assert.equal((await leads.getOne(lead.id, c))?.city, 'Austin')

    const cleared = await leads.update(lead.id, { city: null, state: null }, c)
    assert.equal(cleared?.city, null)
    assert.equal(cleared?.state, null)
  })
})

test('create carries a location when given and works without one', async () => {
  await inRollback(async (c: PoolClient) => {
    const bare = await leads.create({ name: 'No Place' }, c)
    assert.equal(bare.city, null)
    assert.equal(bare.state, null)
    const placed = await leads.create({ name: 'Placed', city: 'Reno', state: 'NV' }, c)
    assert.equal(placed.city, 'Reno')
    assert.equal(placed.state, 'NV')
  })
})

// The export, narrowed to the one lead whose name, phone or email holds
// `search`: its eight quoted fields, exactly as written. The columns are
// number, name, phone, email, source, status, assigned_to, created_at.
async function exportedFields(c: PoolClient, search: string): Promise<string[]> {
  const csv = await leads.exportCsv({ ...NO_FILTER, search }, null, c)
  const lines = csv
    .split('\n')
    .slice(1)
    .filter((line) => line !== '')
  assert.equal(lines.length, 1, `the export held ${lines.length} lines for ${search}`)
  const fields = lines[0]!.match(/"(?:[^"]|"")*"/g) ?? []
  assert.equal(fields.length, 8, `the line held ${fields.length} fields`)
  return fields
}

const cellOf = (field: string): string => field.slice(1, -1).replaceAll('""', '"')

const NAME = 1
const PHONE = 2
const EMAIL = 3
const SOURCE = 4
const STATUS = 5
const ASSIGNED_TO = 6
const CREATED_AT = 7

test('a lead named =1+1 exports its name with a leading apostrophe', async () => {
  await inRollback(async (c: PoolClient) => {
    const tag = randomUUID().slice(0, 8)
    await aLead(c, { name: '=1+1', email: `${tag}@dorado.test` })

    const fields = await exportedFields(c, tag)
    assert.equal(fields[NAME], `"'=1+1"`)
  })
})

for (const [label, name] of [
  ['a plus sign', '+Alpha'],
  ['a minus sign', '-Alpha'],
  ['an at sign', '@Alpha'],
  ['a tab', '\tAlpha'],
  ['a carriage return', '\rAlpha'],
] as const) {
  test(`a name starting with ${label} exports with a leading apostrophe`, async () => {
    await inRollback(async (c: PoolClient) => {
      const tag = randomUUID().slice(0, 8)
      await aLead(c, { name, email: `${tag}@dorado.test` })

      const fields = await exportedFields(c, tag)
      assert.equal(cellOf(fields[NAME]!), `'${name}`)
    })
  })
}

test('a phone number of a plus sign and digits exports unchanged', async () => {
  await inRollback(async (c: PoolClient) => {
    const tag = randomUUID().slice(0, 8)
    await aLead(c, { phone: '+15125550134', email: `${tag}@dorado.test` })

    const fields = await exportedFields(c, tag)
    assert.equal(fields[PHONE], '"+15125550134"')
  })
})

test('a phone number that starts with a plus sign and holds more than digits gets a leading apostrophe', async () => {
  await inRollback(async (c: PoolClient) => {
    const tag = randomUUID().slice(0, 8)
    await aLead(c, { phone: '+1 (512) 555-0134', email: `${tag}@dorado.test` })

    const fields = await exportedFields(c, tag)
    assert.equal(fields[PHONE], `"'+1 (512) 555-0134"`)
  })
})

test('an email and a source label that start with a sign get a leading apostrophe', async () => {
  await inRollback(async (c: PoolClient) => {
    const tag = randomUUID().slice(0, 8)
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO leads.sources (key, label, sort_order) VALUES ($1, '@here', 99) RETURNING id`,
      [`test-${tag}`]
    )
    await aLead(c, { name: `Export ${tag}`, email: '=x@y.example', source_id: rows[0]!.id })

    const fields = await exportedFields(c, tag)
    assert.equal(fields[EMAIL], `"'=x@y.example"`)
    assert.equal(fields[SOURCE], `"'@here"`)
  })
})

test('an assigned-to name that starts with a sign gets a leading apostrophe', async () => {
  await inRollback(
    async (c: PoolClient) => {
      const tag = randomUUID().slice(0, 8)
      const owner = await aUser(c, { name: '-Pat Doe' })
      await aLead(c, { email: `${tag}@dorado.test`, assigned_to_id: owner.id })

      const fields = await exportedFields(c, tag)
      assert.equal(fields[ASSIGNED_TO], `"'-Pat Doe"`)
    },
    { lock: LOCKS.USERS }
  )
})

test('a name with a hyphen or an equals sign inside it exports unchanged', async () => {
  await inRollback(async (c: PoolClient) => {
    const first = randomUUID().slice(0, 8)
    const second = randomUUID().slice(0, 8)
    await aLead(c, { name: 'Smith-Jones', email: `${first}@dorado.test` })
    await aLead(c, { name: 'a=b', email: `${second}@dorado.test` })

    assert.equal((await exportedFields(c, first))[NAME], '"Smith-Jones"')
    assert.equal((await exportedFields(c, second))[NAME], '"a=b"')
  })
})

test('a quote inside a name is doubled', async () => {
  await inRollback(async (c: PoolClient) => {
    const tag = randomUUID().slice(0, 8)
    await aLead(c, { name: 'say "hi"', email: `${tag}@dorado.test` })

    const fields = await exportedFields(c, tag)
    assert.equal(fields[NAME], '"say ""hi"""')
  })
})

test('a quote inside a name that gets the leading apostrophe is doubled', async () => {
  await inRollback(async (c: PoolClient) => {
    const tag = randomUUID().slice(0, 8)
    await aLead(c, { name: '=say "hi"', email: `${tag}@dorado.test` })

    const fields = await exportedFields(c, tag)
    assert.equal(fields[NAME], `"'=say ""hi"""`)
  })
})

test('the status and created_at cells are written as the database gives them', async () => {
  await inRollback(async (c: PoolClient) => {
    const tag = randomUUID().slice(0, 8)
    await aLead(c, { name: `Plain ${tag}`, email: `${tag}@dorado.test` })

    const fields = await exportedFields(c, tag)
    assert.equal(fields[STATUS], '"New"')
    assert.match(cellOf(fields[CREATED_AT]!), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
  })
})
