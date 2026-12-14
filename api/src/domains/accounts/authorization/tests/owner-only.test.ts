import { test, vi, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aLead, aUser, anUnknownId } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'

vi.mock('#providers/nfusion/feed.ts', () => ({ SOURCE_ID: 'nfusion', fetchQuotes: vi.fn() }))

import { fetchQuotes } from '#providers/nfusion/feed.ts'

// Ruling 155: the owner-only set. An employee gets 403 on every one; an owner
// is never refused by the guard (404 means the endpoint does not exist yet).

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

type Probe = {
  name: string
  method: 'get' | 'post' | 'patch' | 'put' | 'delete'
  url: string
  body?: object
}

const probes = (target: string, metal: string, source: string): Probe[] => [
  {
    name: 'assign',
    method: 'post',
    url: '/api/crm/assignments',
    body: { subject_kind: 'lead', subject_id: target, assigned_to_id: target },
  },
  {
    name: 'employee enable/disable',
    method: 'patch',
    url: `/api/employees/${target}`,
    body: { enabled: false },
  },
  {
    name: 'employee role',
    method: 'patch',
    url: `/api/employees/${target}`,
    body: { role: 'owner' },
  },
  { name: 'assignment rules list', method: 'get', url: '/api/crm/assignment-rules' },
  {
    name: 'assignment rules create',
    method: 'post',
    url: '/api/crm/assignment-rules',
    body: { subject_kind: 'lead', strategy: 'fixed', enabled: false },
  },
  {
    name: 'assignment rules patch',
    method: 'patch',
    url: `/api/crm/assignment-rules/${target}`,
    body: { enabled: false },
  },
  { name: 'bank reveal', method: 'get', url: `/api/payments/details/${target}/bank` },
  { name: 'rates', method: 'patch', url: `/api/rates/${metal}`, body: {} },
  {
    name: 'spot adjustments',
    method: 'patch',
    url: `/api/spots/adjustments/${metal}/${source}`,
    body: {},
  },
  {
    name: 'spot adjustments remove',
    method: 'delete',
    url: `/api/spots/adjustments/${metal}/${source}`,
  },
  {
    name: 'customer credit',
    method: 'post',
    url: `/api/users/${target}/credit`,
    body: { op: 'add', amount: 1 },
  },
  {
    name: 'user role change',
    method: 'patch',
    url: `/api/users/${target}`,
    body: { role: 'owner' },
  },
  // Round 5: the staff list that carries contact details is the owner's; the
  // names an employee needs come from GET /api/employees.
  { name: 'staff list with contact details', method: 'get', url: '/api/users/admins' },
  // Freeze all writes spots.adjustments, which the owner alone sets and
  // removes. The empty body is enough to tell a guard from a missing endpoint.
  { name: 'freeze all', method: 'post', url: '/api/spots/freeze' },
]

test('every owner-only endpoint returns 403 to an employee', async () => {
  await inPinnedTransaction(
    async (c) => {
      const employee = await anEmployee(c)
      // Assigned to the employee, so a 403 on the customer comes from the
      // owner-only keys, not from the assignment scope.
      const customer = await aUser(c)
      await assignTo(c, 'auth.users', customer.id, employee.id)
      const refused: string[] = []
      await as(
        employee,
        async () => {
          for (const p of probes(customer.id, anUnknownId(), anUnknownId())) {
            const res = await request(app)
              [p.method](p.url)
              .send(p.body ?? {})
            if (res.status !== 403)
              refused.push(
                `${p.name} (${p.method} ${p.url.replace(customer.id, ':id')}) -> ${res.status}`
              )
          }
        },
        'employee'
      )
      assert.deepEqual(refused, [], 'owner-only endpoints an employee was not refused on')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.USERS, LOCKS.RATES, LOCKS.SPOTS_SETTINGS] }
  )
})

test('no owner-only endpoint refuses an owner at the guard', async () => {
  await inPinnedTransaction(
    async (c) => {
      const owner = await anOwner(c)
      const customer = await aUser(c)
      const wrong: string[] = []
      // A 404 means the endpoint is missing only when the URL names no row: a
      // URL naming the customer, or the unknown metal or source, may 404 on it.
      const [metal, source] = [anUnknownId(), anUnknownId()]
      const namesARow = (url: string) => [customer.id, metal, source].some((id) => url.includes(id))
      await as(
        owner,
        async () => {
          for (const p of probes(customer.id, metal, source)) {
            const res = await request(app)
              [p.method](p.url)
              .send(p.body ?? {})
            if ([401, 403, 404].includes(res.status) && !(res.status === 404 && namesARow(p.url))) {
              wrong.push(`${p.name} -> ${res.status}`)
            }
          }
        },
        'owner'
      )
      assert.deepEqual(wrong, [], 'an owner met a guard or a missing endpoint')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.USERS, LOCKS.RATES, LOCKS.SPOTS_SETTINGS] }
  )
})

test('an employee still reaches staff endpoints that are not owner-only', async () => {
  await inPinnedTransaction(
    async (c) => {
      const employee = await anEmployee(c)
      await as(
        employee,
        async () => {
          // The two summaries are staff reads, scoped by the viewer (decision D1).
          for (const url of [
            '/api/rates/admin',
            '/api/orders/sorts',
            '/api/employees',
            '/api/leads/summary',
            '/api/orders/summary',
          ]) {
            const res = await request(app).get(url)
            assert.equal(res.status, 200, `${url} answered ${res.status} to an employee`)
          }
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id }
  )
})

// Routes dev gained after the roles lane was written: assigning in bulk and
// the Assign picker are the owner's (ruling 155). The two totals reads are
// not: they are staff reads scoped by the viewer, like the lists (decision D1;
// see crm/funnel/tests/employee-summary.test.ts and
// orders/tests/employee-summary.test.ts).
test("the bulk assign and the assignee picker are the owner's", async () => {
  await inPinnedTransaction(
    async (c) => {
      const employee = await anEmployee(c)
      const owner = await anOwner(c)
      const lead = await aLead(c, { assigned_to_id: employee.id })
      const reads = ['/api/leads/assignees']
      const assign = { lead_ids: [lead.id], assigned_to_id: owner.id }
      await as(
        employee,
        async () => {
          for (const url of reads) {
            const res = await request(app).get(url)
            assert.equal(res.status, 403, `${url} answered ${res.status} to an employee`)
          }
          const res = await request(app).post('/api/leads/assign').send(assign)
          assert.equal(res.status, 403, `bulk assign answered ${res.status} to an employee`)
        },
        'employee'
      )
      await as(
        owner,
        async () => {
          for (const url of reads) {
            const res = await request(app).get(url)
            assert.equal(res.status, 200, `${url} answered ${res.status} to an owner`)
          }
          const res = await request(app).post('/api/leads/assign').send(assign)
          assert.equal(res.status, 200, res.text)
          assert.equal(res.body[0].assigned_to_id, owner.id)
        },
        'owner'
      )
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] }
  )
})

// Round 5, rule 2: GET /api/users/admins answers every staff member's full
// user row (email, phone, notes, ban reason), and a colleague's user row is
// not assigned to an employee, so the list is the owner's.
test("the staff list with contact details is the owner's: an employee is refused and sees no row", async () => {
  await inPinnedTransaction(
    async (c) => {
      const employee = await anEmployee(c)
      const owner = await anOwner(c)
      await as(
        employee,
        async () => {
          const res = await request(app).get('/api/users/admins')
          assert.equal(res.status, 403, `an employee answered ${res.status}`)
          assert.ok(
            !JSON.stringify(res.body).includes(owner.email),
            'the refusal listed the email of a staff member'
          )
        },
        'employee'
      )
      await as(
        owner,
        async () => {
          const res = await request(app).get('/api/users/admins')
          assert.equal(res.status, 200, `an owner answered ${res.status}: ${res.text}`)
          const ids = (res.body as { id: string }[]).map((row) => row.id)
          assert.ok(ids.includes(employee.id), 'the owner does not see the employee')
          assert.ok(ids.includes(owner.id), 'the owner does not see the owner')
        },
        'owner'
      )
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] }
  )
})

// Freeze all writes spots.adjustments, so it is the owner's;
// refreshing the spots from the feed stays open to all staff.
const adjustmentsOf = async (c: PoolClient): Promise<string> =>
  JSON.stringify(
    (await c.query(`SELECT * FROM spots.adjustments ORDER BY metal_id, source_id`)).rows
  )

const SPOT_LOCKS = [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS, LOCKS.SPOTS_SETTINGS]

test("freeze all is the owner's: an employee is refused and no adjustment is written or changed", async () => {
  await inPinnedTransaction(
    async (c) => {
      const employee = await anEmployee(c)
      const before = await adjustmentsOf(c)
      await as(
        employee,
        async () => {
          const res = await request(app).post('/api/spots/freeze').send({ reason: 'feed down' })
          assert.equal(
            res.status,
            403,
            `an employee answered ${res.status}: ${res.text.slice(0, 120)}`
          )
        },
        'employee'
      )
      assert.equal(
        await adjustmentsOf(c),
        before,
        'a refused freeze wrote or changed an adjustment'
      )
    },
    { actor: TEST_ACTOR.id, lock: SPOT_LOCKS }
  )
})

test('freeze all by an owner freezes every metal, as before', async () => {
  await inPinnedTransaction(
    async (c) => {
      const owner = await anOwner(c)
      const before = await adjustmentsOf(c)
      await as(
        owner,
        async () => {
          const res = await request(app).post('/api/spots/freeze').send({ reason: 'feed down' })
          assert.equal(
            res.status,
            200,
            `an owner answered ${res.status}: ${res.text.slice(0, 120)}`
          )
          assert.ok(
            res.body.spots.every((s: { state: string }) => s.state === 'frozen'),
            'a metal is not frozen'
          )
        },
        'owner'
      )
      assert.notEqual(await adjustmentsOf(c), before, 'no adjustment was written')
    },
    { actor: TEST_ACTOR.id, lock: SPOT_LOCKS }
  )
})

test('refreshing the spots stays open to an employee and to an owner', async () => {
  await inPinnedTransaction(
    async (c) => {
      const employee = await anEmployee(c)
      const owner = await anOwner(c)
      for (const [who, role] of [
        [employee, 'employee'],
        [owner, 'owner'],
      ] as const) {
        vi.mocked(fetchQuotes).mockResolvedValueOnce([
          { metal_id: 'Gold', ask: 2345.67, bid: 2344.56, dollar_change: 1, percent_change: 0.1 },
        ])
        await as(
          who,
          async () => {
            const res = await request(app).post('/api/spots/refresh')
            assert.equal(
              res.status,
              200,
              `${role} answered ${res.status}: ${res.text.slice(0, 120)}`
            )
          },
          role
        )
      }
    },
    { actor: TEST_ACTOR.id, lock: SPOT_LOCKS }
  )
})
