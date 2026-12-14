import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aLead, aNote } from '#shared/testing/builders/index.ts'
import { anAssignmentRule, anEmployee, anOwner, listOf } from '#shared/testing/roles.ts'
import type { PoolClient } from 'pg'

// Ruling 155: an employee sees the leads assigned to them; documents, notes,
// timeline and estimate items follow the lead.

await mockSessions()
const { default: app } = await import('#app')

const OPTIONS = { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] }

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const world = async (c: PoolClient) => {
  const me = await anEmployee(c)
  const other = await anEmployee(c)
  const owner = await anOwner(c)
  const mine = await aLead(c, { assigned_to_id: me.id })
  const theirs = await aLead(c, { assigned_to_id: other.id })
  const nobodys = await aLead(c, { assigned_to_id: null })
  return { me, owner, mine, theirs, nobodys }
}

test('an employee listing leads gets only the leads assigned to them', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, mine, theirs, nobodys } = await world(c)
    await as(
      me,
      async () => {
        const res = await request(app).get('/api/leads')
        assert.equal(res.status, 200, res.text)
        const ids = listOf(res.body).map((l) => l.id)
        assert.ok(ids.includes(mine.id), 'the employee lost their own lead')
        assert.ok(!ids.includes(theirs.id), "the employee saw a colleague's lead")
        assert.ok(!ids.includes(nobodys.id), 'the employee saw an unassigned lead')
      },
      'employee'
    )
  }, OPTIONS)
})

test('an owner listing leads gets every lead, unassigned included', async () => {
  await inPinnedTransaction(async (c) => {
    const { owner, mine, theirs, nobodys } = await world(c)
    await as(
      owner,
      async () => {
        const res = await request(app).get('/api/leads')
        assert.equal(res.status, 200, res.text)
        const ids = listOf(res.body).map((l) => l.id)
        for (const lead of [mine, theirs, nobodys]) assert.ok(ids.includes(lead.id))
      },
      'owner'
    )
  }, OPTIONS)
})

test('an employee reading a lead not assigned to them gets 403; one assigned, 200', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, mine, theirs, nobodys } = await world(c)
    await as(
      me,
      async () => {
        assert.equal((await request(app).get(`/api/leads/${mine.id}`)).status, 200)
        assert.equal((await request(app).get(`/api/leads/${theirs.id}`)).status, 403)
        assert.equal((await request(app).get(`/api/leads/${nobodys.id}`)).status, 403)
      },
      'employee'
    )
  }, OPTIONS)
})

test('documents, timeline and notes of a lead follow the lead', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, mine, theirs } = await world(c)
    await aNote(c, { lead_id: mine.id })
    await aNote(c, { lead_id: theirs.id })
    await as(
      me,
      async () => {
        for (const child of ['documents', 'timeline']) {
          const allowed = await request(app).get(`/api/leads/${mine.id}/${child}`)
          assert.equal(
            allowed.status,
            200,
            `${child} of an assigned lead answered ${allowed.status}`
          )
          const refused = await request(app).get(`/api/leads/${theirs.id}/${child}`)
          assert.equal(
            refused.status,
            403,
            `${child} of an unassigned lead answered ${refused.status}`
          )
        }
        const notes = await request(app).get('/api/notes').query({ lead_id: mine.id })
        assert.equal(notes.status, 200, notes.text)
        assert.equal(listOf(notes.body).length, 1)
        const foreign = await request(app).get('/api/notes').query({ lead_id: theirs.id })
        assert.equal(foreign.status, 403, `notes of an unassigned lead answered ${foreign.status}`)
      },
      'employee'
    )
  }, OPTIONS)
})

test('an employee cannot patch or delete a lead that is not assigned to them', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, theirs } = await world(c)
    await as(
      me,
      async () => {
        const patch = await request(app).patch(`/api/leads/${theirs.id}`).send({ priority: 'High' })
        assert.equal(patch.status, 403, `patch answered ${patch.status}`)
        const del = await request(app).delete(`/api/leads/${theirs.id}`)
        assert.equal(del.status, 403, `delete answered ${del.status}`)
      },
      'employee'
    )
  }, OPTIONS)
})

// The surfaces reached through a lead (ruling 155: child rows follow the
// parent). Each lead gets its own number, since texts and calls find their
// lead by the last ten digits.
const aPhone = () => `512${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`

const withNumbers = async (c: PoolClient) => {
  const me = await anEmployee(c)
  const other = await anEmployee(c)
  const owner = await anOwner(c)
  const minePhone = aPhone()
  const theirsPhone = aPhone()
  const mine = await aLead(c, { assigned_to_id: me.id, phone: minePhone })
  const theirs = await aLead(c, { assigned_to_id: other.id, phone: theirsPhone })
  const text = async (phone: string) =>
    (
      await c.query<{ id: string }>(
        `INSERT INTO crm.sms_messages (direction, provider, provider_sid, from_number, to_number, body, status)
         VALUES ('inbound', 'twilio', $1, $2, '+15125550000', 'hello', 'received') RETURNING id`,
        [`SM${aPhone()}${aPhone()}`, `+1${phone}`]
      )
    ).rows[0]!.id
  const call = async (phone: string) =>
    (
      await c.query<{ id: string }>(
        `INSERT INTO crm.calls (provider, provider_sid, direction, from_number, to_number, status)
         VALUES ('twilio', $1, 'inbound', $2, '+15125550000', 'completed') RETURNING id`,
        [`CA${aPhone()}${aPhone()}`, `+1${phone}`]
      )
    ).rows[0]!.id
  return {
    me,
    owner,
    mine,
    theirs,
    minePhone,
    theirsPhone,
    mineText: await text(minePhone),
    theirsText: await text(theirsPhone),
    mineCall: await call(minePhone),
    theirsCall: await call(theirsPhone),
  }
}

test('the activity feed shows an employee only the leads assigned to them; an owner, all', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, owner, mine, theirs } = await withNumbers(c)
    const subjects = async () =>
      (
        (await request(app).get('/api/activity').query({ limit: 500 })).body as {
          subject_id: string
        }[]
      ).map((r) => r.subject_id)
    await as(
      me,
      async () => {
        const ids = await subjects()
        assert.ok(ids.includes(mine.id), 'the employee lost activity on their own lead')
        assert.ok(!ids.includes(theirs.id), "the employee saw activity on a colleague's lead")
      },
      'employee'
    )
    await as(
      owner,
      async () => {
        const ids = await subjects()
        assert.ok(ids.includes(mine.id) && ids.includes(theirs.id), 'the owner is missing activity')
      },
      'owner'
    )
  }, OPTIONS)
})

test('the inbox shows an employee only conversations with their leads; an owner, all', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, owner, minePhone, theirsPhone } = await withNumbers(c)
    const phones = async () =>
      ((await request(app).get('/api/inbox')).body as { phone: string | null }[]).map(
        (r) => r.phone
      )
    await as(
      me,
      async () => {
        const seen = await phones()
        assert.ok(seen.includes(`+1${minePhone}`), 'the employee lost their own conversation')
        assert.ok(!seen.includes(`+1${theirsPhone}`), "the employee saw a colleague's conversation")
      },
      'employee'
    )
    await as(
      owner,
      async () => {
        const seen = await phones()
        assert.ok(seen.includes(`+1${minePhone}`) && seen.includes(`+1${theirsPhone}`))
      },
      'owner'
    )
  }, OPTIONS)
})

test("texts and calls follow the lead: an employee reads theirs and is refused a colleague's", async () => {
  await inPinnedTransaction(async (c) => {
    const w = await withNumbers(c)
    await as(
      w.me,
      async () => {
        assert.equal(
          (
            await request(app)
              .get('/api/sms')
              .query({ number: `+1${w.minePhone}` })
          ).status,
          200
        )
        assert.equal(
          (
            await request(app)
              .get('/api/sms')
              .query({ number: `+1${w.theirsPhone}` })
          ).status,
          403
        )
        assert.equal((await request(app).get(`/api/sms/${w.mineText}`)).status, 200)
        assert.equal((await request(app).get(`/api/sms/${w.theirsText}`)).status, 403)
        assert.notEqual((await request(app).get(`/api/calls/${w.mineCall}`)).status, 403)
        assert.equal((await request(app).get(`/api/calls/${w.theirsCall}`)).status, 403)
      },
      'employee'
    )
    await as(
      w.owner,
      async () => {
        assert.equal((await request(app).get(`/api/sms/${w.theirsText}`)).status, 200)
        assert.notEqual((await request(app).get(`/api/calls/${w.theirsCall}`)).status, 403)
      },
      'owner'
    )
  }, OPTIONS)
})

test('a note is edited and deleted only through a lead assigned to the employee; an owner, any', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, owner, mine, theirs } = await world(c)
    const mineNote = await aNote(c, { lead_id: mine.id })
    const theirsNote = await aNote(c, { lead_id: theirs.id })
    await as(
      me,
      async () => {
        assert.equal(
          (await request(app).patch(`/api/notes/${mineNote.id}`).send({ body: 'mine' })).status,
          200
        )
        assert.equal(
          (await request(app).patch(`/api/notes/${theirsNote.id}`).send({ body: 'x' })).status,
          403
        )
        assert.equal((await request(app).delete(`/api/notes/${theirsNote.id}`)).status, 403)
      },
      'employee'
    )
    await as(
      owner,
      async () => {
        assert.equal(
          (await request(app).patch(`/api/notes/${theirsNote.id}`).send({ body: 'owner' })).status,
          200
        )
      },
      'owner'
    )
  }, OPTIONS)
})

// Dev gained the export, the estimated-value sort and the page total after the
// roles lane was written; each reads the same filters, so each is scoped.
test("an employee's export, estimated-value sort and page total hold only their leads", async () => {
  await inPinnedTransaction(async (c) => {
    const { me, owner, mine, theirs, nobodys } = await world(c)
    await as(
      me,
      async () => {
        const csv = await request(app).get('/api/leads/export')
        assert.equal(csv.status, 200, csv.text)
        assert.ok(csv.text.includes(mine.number), "the export lost the employee's lead")
        assert.ok(!csv.text.includes(theirs.number), "the export held a colleague's lead")
        assert.ok(!csv.text.includes(nobodys.number), 'the export held an unassigned lead')

        const ranked = await request(app).get('/api/leads').query({ sort: 'estimated_value' })
        assert.equal(ranked.status, 200, ranked.text)
        const ids = listOf(ranked.body).map((l) => l.id)
        assert.ok(ids.includes(mine.id))
        assert.ok(!ids.includes(theirs.id) && !ids.includes(nobodys.id))
        assert.equal(ranked.body.total, ids.length, 'the total counted leads the page hides')
      },
      'employee'
    )
    await as(
      owner,
      async () => {
        const csv = await request(app).get('/api/leads/export')
        for (const lead of [mine, theirs, nobodys]) assert.ok(csv.text.includes(lead.number))
      },
      'owner'
    )
  }, OPTIONS)
})

// Decision D2 (roles-2 round) lets an employee name themself when an order is
// created. A lead that exists is reassigned by an owner only.
test('an employee cannot reassign a lead that exists, not even to themself', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, mine } = await world(c)
    const other = await anEmployee(c)
    await as(
      me,
      async () => {
        for (const assigned_to_id of [me.id, other.id, null]) {
          const res = await request(app).patch(`/api/leads/${mine.id}`).send({ assigned_to_id })
          assert.equal(res.status, 403, `naming ${assigned_to_id} answered ${res.status}`)
        }
        const priority = await request(app)
          .patch(`/api/leads/${mine.id}`)
          .send({ priority: 'High' })
        assert.equal(priority.status, 200, `a write naming no assignee answered ${priority.status}`)
      },
      'employee'
    )
    const { rows } = await c.query<{ assigned_to_id: string | null }>(
      `SELECT assigned_to_id FROM leads.leads WHERE id = $1`,
      [mine.id]
    )
    assert.equal(rows[0]?.assigned_to_id, me.id, 'a refused patch moved the lead')
  }, OPTIONS)
})

// Decision record item 126: a lead an employee creates is theirs, the same
// answer as for an order, unless an enabled lead rule assigns it.
const assignmentsOfLead = async (c: PoolClient, lead_id: string) =>
  (
    await c.query<{ assigned_to_id: string | null; rule_id: string | null }>(
      `SELECT assigned_to_id, rule_id FROM crm.assignments WHERE lead_id = $1 ORDER BY assigned_at, id`,
      [lead_id]
    )
  ).rows

const aLeadBody = (phone: string) => ({
  name: 'Employee Made Lead',
  phone,
  email: `${phone}@dorado.test`,
  priority: 'Medium',
})

test('a lead an employee creates with no rule enabled is assigned to them, leaves one row, and they read it back', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    await c.query(`UPDATE crm.assignment_rules SET enabled = false WHERE subject_kind = 'lead'`)
    await as(
      me,
      async () => {
        const made = await request(app).post('/api/leads').send(aLeadBody('5125550141'))
        assert.equal(made.status, 201, made.text)
        assert.equal(made.body.assigned_to_id, me.id, 'the lead the employee made is nobody’s')
        const rows = await assignmentsOfLead(c, made.body.id)
        assert.equal(rows.length, 1, 'the assignment left no crm.assignments row')
        assert.equal(rows[0]?.assigned_to_id, me.id)
        assert.equal(rows[0]?.rule_id, null)
        const read = await request(app).get(`/api/leads/${made.body.id}`)
        assert.equal(
          read.status,
          200,
          `the employee cannot read the lead they made: ${read.status}`
        )
      },
      'employee'
    )
  }, OPTIONS)
})

test('an enabled lead rule still decides the assignee of a lead an employee creates', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const member = await anEmployee(c)
    await c.query(`UPDATE crm.assignment_rules SET enabled = false WHERE subject_kind = 'lead'`)
    const rule = await anAssignmentRule(c, 'lead', 'fixed', [member.id])
    await as(
      me,
      async () => {
        const made = await request(app).post('/api/leads').send(aLeadBody('5125550142'))
        assert.equal(made.status, 201, made.text)
        assert.equal(made.body.assigned_to_id, member.id, 'the rule did not win')
        const rows = await assignmentsOfLead(c, made.body.id)
        assert.equal(rows.length, 1)
        assert.equal(rows[0]?.rule_id, rule.id)
      },
      'employee'
    )
  }, OPTIONS)
})

test('an employee who sends assigned_to_id on a lead create is refused with 403 and writes no lead', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    await as(
      me,
      async () => {
        for (const [i, assigned_to_id] of [me.id, other.id, null].entries()) {
          const phone = `512555015${i}`
          const refused = await request(app)
            .post('/api/leads')
            .send({ ...aLeadBody(phone), assigned_to_id })
          assert.equal(refused.status, 403, `naming ${assigned_to_id} answered ${refused.status}`)
          const { rows } = await c.query(`SELECT 1 FROM leads.leads WHERE phone = $1`, [phone])
          assert.equal(rows.length, 0, 'a refused create wrote a lead anyway')
        }
      },
      'employee'
    )
  }, OPTIONS)
})
