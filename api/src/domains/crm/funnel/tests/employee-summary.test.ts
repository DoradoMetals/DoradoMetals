import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import { LeadPage, LeadSummary } from '@dorado/contracts'
import { mockSessions, restoreSessions, as, anonymous } from '#shared/testing/session.ts'
import { TEST_ACTOR, TEST_CUSTOMER } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aTag } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner } from '#shared/testing/roles.ts'

// GET /api/leads/summary is a staff read, scoped by the viewer like the leads
// list (decision D1 of the roles-2 round, ruling 155). An owner's summary
// counts every lead, unassigned ones included; an employee's counts only the
// leads assigned to them, and every count the summary returns is the number
// the scoped list returns for the same viewer and the same window.

await mockSessions()
const { default: app } = await import('#app')

const OPTIONS = { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] }

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

// The seeded rows sit in March 2003, where nothing else lives, so the window
// makes the numbers exact. 2003-03-03 is a Monday; weeks are date_trunc('week').
const WINDOW = { created_from: '2003-03-01', created_to: '2003-03-15' }

let numbers = 0
const aPhone = (): string =>
  `512557${String((numbers += 1) * 71 + Math.floor(Math.random() * 60))
    .padStart(4, '0')
    .slice(-4)}`

type Seed = {
  created_at: string
  assigned_to_id: string | null
  contacted_after_hours?: number
  converted_at?: string
  archived?: boolean
}

async function aSeededLead(c: PoolClient, seed: Seed): Promise<{ id: string; phone: string }> {
  const phone = aPhone()
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO leads.leads (name, phone, email, created_at, contacted_at, converted_at,
                              archived_at, assigned_to_id)
     VALUES ($1, $2, $3, $4::timestamptz,
             $4::timestamptz + make_interval(hours => $5::int),
             $6::timestamptz,
             CASE WHEN $7::boolean THEN $4::timestamptz + interval '1 day' END,
             $8)
     RETURNING id`,
    [
      `Employee Summary Lead ${aTag()}`,
      phone,
      `${aTag()}@dorado.test`,
      seed.created_at,
      seed.contacted_after_hours ?? null,
      seed.converted_at ?? null,
      seed.archived === true,
      seed.assigned_to_id,
    ]
  )
  return { id: rows[0]!.id, phone }
}

async function aText(c: PoolClient, phone: string, direction: 'inbound' | 'outbound') {
  await c.query(
    `INSERT INTO crm.sms_messages
            (direction, provider, provider_sid, from_number, to_number, body, status, created_at)
     VALUES ($1, 'twilio', $2, $3, $4, 'body', $5, '2003-03-04T12:00:00Z')`,
    [
      direction,
      `SMemployee${aTag()}${direction}`,
      direction === 'inbound' ? phone : '5125550000',
      direction === 'inbound' ? '5125550000' : phone,
      direction === 'inbound' ? 'received' : 'sent',
    ]
  )
}

async function aCall(c: PoolClient, phone: string, direction: 'inbound' | 'outbound') {
  await c.query(
    `INSERT INTO crm.calls (provider_sid, direction, from_number, to_number, status, started_at)
     VALUES ($1, $2::crm.call_direction, $3, $4, 'completed'::crm.call_status,
             '2003-03-10T12:00:00Z')`,
    [
      `CAemployee${aTag()}${direction}`,
      direction,
      direction === 'inbound' ? phone : '5125550000',
      direction === 'inbound' ? '5125550000' : phone,
    ]
  )
}

// The window is 2003-03-01 .. 2003-03-15 and the window before it is
// 2003-02-15 .. 2003-03-01. Three people's leads:
//
//   me (employee)   M1 03-03  contacted +2h               texted out and in
//                   M2 03-04  never contacted
//                   M3 03-05  contacted +6h, converted    texted out only
//                   M4 03-06  archived
//                   P1 02-20  contacted +8h, converted    texted out only   (earlier window)
//   other employee  T1 03-10  contacted +4h               called out and in
//                   T2 03-11  never contacted
//                   T3 03-12  archived
//                   T4 03-09  converted, never contacted
//                   P2 02-21  never contacted                               (earlier window)
//   nobody          N1 03-12  never contacted
//                   N2 03-13  contacted +1h               texted out and in
//                   P3 02-22  contacted +5h                                 (earlier window)
async function world(c: PoolClient) {
  const me = await anEmployee(c)
  const other = await anEmployee(c)
  const owner = await anOwner(c)
  const idle = await anEmployee(c)

  const m1 = await aSeededLead(c, {
    created_at: '2003-03-03T10:00:00Z',
    contacted_after_hours: 2,
    assigned_to_id: me.id,
  })
  await aSeededLead(c, { created_at: '2003-03-04T10:00:00Z', assigned_to_id: me.id })
  const m3 = await aSeededLead(c, {
    created_at: '2003-03-05T10:00:00Z',
    contacted_after_hours: 6,
    converted_at: '2003-03-06T10:00:00Z',
    assigned_to_id: me.id,
  })
  await aSeededLead(c, {
    created_at: '2003-03-06T10:00:00Z',
    assigned_to_id: me.id,
    archived: true,
  })
  const p1 = await aSeededLead(c, {
    created_at: '2003-02-20T10:00:00Z',
    contacted_after_hours: 8,
    converted_at: '2003-02-22T10:00:00Z',
    assigned_to_id: me.id,
  })

  const t1 = await aSeededLead(c, {
    created_at: '2003-03-10T10:00:00Z',
    contacted_after_hours: 4,
    assigned_to_id: other.id,
  })
  await aSeededLead(c, { created_at: '2003-03-11T10:00:00Z', assigned_to_id: other.id })
  await aSeededLead(c, {
    created_at: '2003-03-12T10:00:00Z',
    assigned_to_id: other.id,
    archived: true,
  })
  await aSeededLead(c, {
    created_at: '2003-03-09T10:00:00Z',
    converted_at: '2003-03-10T10:00:00Z',
    assigned_to_id: other.id,
  })
  await aSeededLead(c, { created_at: '2003-02-21T10:00:00Z', assigned_to_id: other.id })

  await aSeededLead(c, { created_at: '2003-03-12T11:00:00Z', assigned_to_id: null })
  const n2 = await aSeededLead(c, {
    created_at: '2003-03-13T10:00:00Z',
    contacted_after_hours: 1,
    assigned_to_id: null,
  })
  await aSeededLead(c, {
    created_at: '2003-02-22T10:00:00Z',
    contacted_after_hours: 5,
    assigned_to_id: null,
  })

  await aText(c, m1.phone, 'outbound')
  await aText(c, m1.phone, 'inbound')
  await aText(c, m3.phone, 'outbound')
  await aText(c, p1.phone, 'outbound')
  await aCall(c, t1.phone, 'outbound')
  await aCall(c, t1.phone, 'inbound')
  await aText(c, n2.phone, 'outbound')
  await aText(c, n2.phone, 'inbound')

  const { rows } = await c.query<{ mine: string[]; rest: string[] }>(
    `SELECT coalesce(array_agg(id) FILTER (WHERE assigned_to_id = $1), '{}') AS mine,
            coalesce(array_agg(id) FILTER (WHERE assigned_to_id IS DISTINCT FROM $1), '{}') AS rest
       FROM leads.leads WHERE name LIKE 'Employee Summary Lead %'`,
    [me.id]
  )
  return { me, other, owner, idle, rest: rows[0]!.rest }
}

const targets = async (c: PoolClient) => {
  const { rows } = await c.query<{ key: string; value: number }>(
    `SELECT key, value FROM crm.targets
      WHERE key IN ('lead_conversion_rate', 'lead_hours_to_first_contact')`
  )
  const value = (key: string) => rows.find((r) => r.key === key)?.value ?? null
  return {
    conversion: value('lead_conversion_rate'),
    hours: value('lead_hours_to_first_contact'),
  }
}

const summaryFor = async (query: Record<string, string> = WINDOW): Promise<LeadSummary> => {
  const res = await request(app).get('/api/leads/summary').query(query)
  assert.equal(res.status, 200, res.text)
  return LeadSummary.parse(res.body)
}

const listTotal = async (query: Record<string, string>): Promise<number> => {
  const res = await request(app)
    .get('/api/leads')
    .query({ ...WINDOW, ...query })
  assert.equal(res.status, 200, res.text)
  return LeadPage.parse(res.body).total
}

test('an employee with no assigned leads gets a summary of nothing, whatever else exists', async () => {
  await inPinnedTransaction(async (c) => {
    const { idle } = await world(c)
    await as(
      idle,
      async () => {
        // No window: every lead in the database is in range, none is theirs.
        const s = await summaryFor({})
        assert.deepEqual(s.totals, { count: 0, unowned: 0, median_hours_to_first_contact: null })
        assert.deepEqual(s.counts_by_status, {
          new: 0,
          contacted: 0,
          converted: 0,
          archived: 0,
          all: 0,
        })
        assert.deepEqual(s.needs_attention, { unassigned: 0, not_contacted: 0, both: 0, total: 0 })
        assert.deepEqual(s.response_rate_by_channel, { text: 0, call: 0, email: 0 })
        assert.deepEqual(s.conversion.history, [])
        assert.equal(s.conversion.rate, 0)
        assert.equal(s.response_rate, 0)
        assert.equal(s.first_contact.median_hours, null)
      },
      'employee'
    )
  }, OPTIONS)
})

test('an employee summary counts only the leads assigned to them, in every count it returns', async () => {
  await inPinnedTransaction(async (c) => {
    const { me } = await world(c)
    const target = await targets(c)
    await as(
      me,
      async () => {
        const s = await summaryFor()
        // M1, M2 and M3 are theirs and open or converted; M4 is archived. T-, N-
        // and P-leads belong to a colleague or to nobody and must not appear.
        assert.deepEqual(
          s.totals,
          { count: 3, unowned: 0, median_hours_to_first_contact: 4 },
          'totals held a lead that is not the employee’s'
        )
        assert.deepEqual(
          s.counts_by_status,
          { new: 1, contacted: 1, converted: 1, archived: 1, all: 3 },
          'a status chip counted a lead that is not the employee’s'
        )
        assert.deepEqual(
          s.needs_attention,
          { unassigned: 0, not_contacted: 1, both: 0, total: 1 },
          'needs attention counted a colleague’s or an unassigned lead'
        )
        assert.deepEqual(s.response_rate_by_channel, { text: 0.5, call: 0, email: 0 })
        assert.equal(s.response_rate, 0.5, 'M1 texted back, M3 did not, of the two reached')
        assert.equal(s.conversion.rate, 0.3333, '1 of 3 converted')
        assert.equal(s.conversion.target, target.conversion)
        assert.deepEqual(s.conversion.history, [
          { week_start: '2003-03-03', leads: 3, converted: 1, rate: 0.3333 },
        ])
        assert.deepEqual(s.first_contact, { median_hours: 4, target_hours: target.hours })
        // The window before it holds only P1 of theirs: converted, +8h, no reply.
        assert.deepEqual(s.deltas, {
          response_rate_pts: 50,
          conversion_rate_pts: -66.67,
          median_first_contact_minutes: -240,
          needs_attention: 1,
        })
      },
      'employee'
    )
  }, OPTIONS)
})

test('an employee summary is exactly the owner summary of the same leads with no other lead in range', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, owner, rest } = await world(c)
    const seen = await as(me, () => summaryFor(), 'employee')
    const everyone = await as(owner, () => summaryFor(), 'owner')
    assert.notDeepEqual(seen.totals, everyone.totals, 'the fixture does not tell the two apart')
    assert.notDeepEqual(seen.deltas, everyone.deltas, 'the deltas do not tell the two apart')

    // Move every lead that is not the employee's ten years back, out of both
    // windows: what the owner then reads is what the employee should have read.
    await c.query(
      `UPDATE leads.leads SET created_at = created_at - interval '10 years' WHERE id = ANY($1)`,
      [rest]
    )
    const alone = await as(owner, () => summaryFor(), 'owner')
    assert.deepEqual(seen, alone, 'the employee summary is not the summary of their own leads')
  }, OPTIONS)
})

test('an owner summary counts every lead, unassigned ones included', async () => {
  await inPinnedTransaction(async (c) => {
    const { owner } = await world(c)
    const target = await targets(c)
    await as(
      owner,
      async () => {
        const s = await summaryFor()
        assert.deepEqual(s.totals, { count: 8, unowned: 2, median_hours_to_first_contact: 3 })
        assert.deepEqual(s.counts_by_status, {
          new: 3,
          contacted: 3,
          converted: 2,
          archived: 2,
          all: 8,
        })
        assert.deepEqual(s.needs_attention, { unassigned: 2, not_contacted: 3, both: 1, total: 4 })
        assert.deepEqual(s.response_rate_by_channel, { text: 0.6667, call: 1, email: 0 })
        assert.equal(s.response_rate, 0.75)
        assert.equal(s.conversion.rate, 0.25)
        assert.equal(s.conversion.target, target.conversion)
        assert.deepEqual(s.conversion.history, [
          { week_start: '2003-03-03', leads: 4, converted: 2, rate: 0.5 },
          { week_start: '2003-03-10', leads: 4, converted: 0, rate: 0 },
        ])
        assert.deepEqual(s.first_contact, { median_hours: 3, target_hours: target.hours })
        assert.deepEqual(s.deltas, {
          response_rate_pts: 75,
          conversion_rate_pts: -8.33,
          median_first_contact_minutes: -210,
          needs_attention: 2,
        })
      },
      'owner'
    )
  }, OPTIONS)
})

test('every count of the summary is the total the scoped list returns, for an employee and for an owner', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, owner } = await world(c)
    for (const [viewer, role] of [
      [me, 'employee'],
      [owner, 'owner'],
    ] as const) {
      await as(
        viewer,
        async () => {
          const s = await summaryFor()
          const who = `${role}: `
          assert.equal(s.totals.count, await listTotal({}), `${who}totals.count`)
          assert.equal(s.counts_by_status.all, await listTotal({}), `${who}all`)
          assert.equal(s.counts_by_status.new, await listTotal({ stage: 'New' }), `${who}new`)
          assert.equal(
            s.counts_by_status.contacted,
            await listTotal({ stage: 'Contacted' }),
            `${who}contacted`
          )
          assert.equal(
            s.counts_by_status.converted,
            await listTotal({ stage: 'Converted' }),
            `${who}converted`
          )
          assert.equal(
            s.counts_by_status.archived,
            await listTotal({ archived: 'true' }),
            `${who}archived`
          )
          const unassigned = await listTotal({ assigned_to: 'unassigned' })
          assert.equal(s.totals.unowned, unassigned, `${who}unowned`)
          assert.equal(s.needs_attention.unassigned, unassigned, `${who}needs_attention.unassigned`)
        },
        role
      )
    }
  }, OPTIONS)
})

test('the leads summary refuses a customer with 403 and an anonymous caller with 401', async () => {
  await inPinnedTransaction(async () => {
    await as(
      { ...TEST_CUSTOMER, role: 'user' },
      async () => {
        assert.equal((await request(app).get('/api/leads/summary')).status, 403)
        assert.equal((await request(app).get('/api/leads/summary').query(WINDOW)).status, 403)
      },
      'user'
    )
    await anonymous(async () => {
      assert.equal((await request(app).get('/api/leads/summary')).status, 401)
    })
  }, OPTIONS)
})

// D1: the business-wide funnel (open, unassigned, never contacted, the response
// rates, the conversion rate) counts every lead, so it is the owner's alone.
test('the business-wide lead funnel is refused to an employee, whatever they hold, and served to an owner', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const owner = await anOwner(c)
    await aSeededLead(c, { created_at: '2003-03-05T10:00:00Z', assigned_to_id: other.id })
    await aSeededLead(c, { created_at: '2003-03-06T10:00:00Z', assigned_to_id: null })
    await as(
      me,
      async () => {
        const res = await request(app).get('/api/leads/funnel')
        assert.equal(res.status, 403, `an employee with no leads answered ${res.status}`)
        assert.equal(res.body.open, undefined, 'the refusal carries the business-wide counts')
      },
      'employee'
    )
    await as(
      owner,
      async () => {
        const res = await request(app).get('/api/leads/funnel')
        assert.equal(res.status, 200, res.text)
        assert.ok(res.body.open >= 2, 'the owner funnel is missing a lead')
        assert.ok(res.body.unassigned >= 1)
      },
      'owner'
    )
  }, OPTIONS)
})
