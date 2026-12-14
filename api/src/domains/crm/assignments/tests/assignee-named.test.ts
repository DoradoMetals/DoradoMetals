import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { Response } from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aLead, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { aRefinerOrder, anEmployee, anOwner } from '#shared/testing/roles.ts'

// Round 4, rule 3: every way to name an assignee goes through the one write
// path, which accepts staff only, and an employee only while enabled. A
// customer, or a disabled employee, answers 422 and nothing is written. An
// enabled employee, with or without a row in auth.employees, and an owner are
// accepted. Each way is tried as an owner, who alone may name anyone.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS],
  })

type Kind = 'lead' | 'order' | 'customer' | 'refining_order'
const WHERE: Record<Kind, { table: string; column: string }> = {
  lead: { table: 'leads.leads', column: 'lead_id' },
  order: { table: 'orders.orders', column: 'order_id' },
  customer: { table: 'auth.users', column: 'user_id' },
  refining_order: { table: 'refining.orders', column: 'refining_order_id' },
}

const LABEL: Record<Kind, string> = {
  lead: 'a lead',
  order: 'an order',
  customer: 'a customer',
  refining_order: 'a refiner order',
}

// The assignee a subject holds, and how many assignment rows name it.
const heldBy = async (c: PoolClient, kind: Kind, id: string) => {
  const { table, column } = WHERE[kind]
  const { rows } = await c.query<{ assigned_to_id: string | null; rows: number }>(
    `SELECT t.assigned_to_id,
            (SELECT count(*)::int FROM crm.assignments a WHERE a.${column} = t.id) AS rows
       FROM ${table} t WHERE t.id = $1`,
    [id]
  )
  return rows[0]!
}

const setEnabled = (c: PoolClient, user_id: string, enabled: boolean) =>
  c.query(
    `INSERT INTO auth.employees (user_id, enabled) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled`,
    [user_id, enabled]
  )

async function world(c: PoolClient) {
  const owner = await anOwner(c)
  const customer = await aUser(c)
  const disabled = await anEmployee(c)
  await setEnabled(c, disabled.id, false)
  const enabled = await anEmployee(c)
  const withRow = await anEmployee(c)
  await setEnabled(c, withRow.id, true)
  const anotherOwner = await anOwner(c)
  const refiner = (
    await c.query<{ id: string }>('SELECT id FROM refiners.refiners ORDER BY id LIMIT 1')
  ).rows[0]
  assert.ok(refiner, 'the test database has no refiner')
  return { owner, customer, disabled, enabled, withRow, anotherOwner, refiner_id: refiner.id }
}
type World = Awaited<ReturnType<typeof world>>

// One way to name an assignee. `prepare` builds the subject the request needs
// (nothing, for a create) and answers the three parts a test uses: the request
// that names an assignee, what the database holds that a refused request must
// leave as it was, and the assignee an accepted request left.
type Attempt = {
  send: (assignee: string) => Promise<Response>
  held: () => Promise<unknown>
  assignee: (res: Response) => Promise<string | null>
}
type Way = { name: string; prepare: (c: PoolClient, w: World) => Promise<Attempt> }

let counter = 0
const aPhone = (): string => `51255503${String(counter++).padStart(2, '0')}`

const ofSubject = (c: PoolClient, kind: Kind, id: string) => ({
  held: () => heldBy(c, kind, id),
  assignee: async () => (await heldBy(c, kind, id)).assigned_to_id,
})

const WAYS: Way[] = [
  {
    name: 'a new order made by an owner (POST /api/orders/admin)',
    prepare: async (c, w) => {
      const buyer = await aUser(c)
      const count = async () =>
        (
          await c.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM orders.orders WHERE user_id = $1`,
            [buyer.id]
          )
        ).rows[0]!.n
      return {
        send: (assigned_to_id) =>
          request(app)
            .post('/api/orders/admin')
            .send({ direction: 'purchase', user_id: buyer.id, assigned_to_id, lots: [] }),
        held: count,
        assignee: async (res) => res.body.order?.assigned_to_id ?? null,
      }
    },
  },
  {
    name: 'a change to an order (PATCH /api/orders/:id)',
    prepare: async (c) => {
      const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
      return {
        send: (assigned_to_id) =>
          request(app).patch(`/api/orders/${order.id}`).send({ assigned_to_id }),
        ...ofSubject(c, 'order', order.id),
      }
    },
  },
  {
    name: 'a new refiner order (POST /api/refining/orders)',
    prepare: async (c, w) => {
      const count = async () =>
        (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM refining.orders`)).rows[0]!.n
      return {
        send: (assigned_to_id) =>
          request(app)
            .post('/api/refining/orders')
            .send({ refiner_id: w.refiner_id, direction: 'buy', assigned_to_id }),
        held: count,
        assignee: async (res) => res.body.assigned_to_id ?? null,
      }
    },
  },
  {
    name: 'a change to a refiner order (PATCH /api/refining/orders/:id)',
    prepare: async (c) => {
      const order = await aRefinerOrder(c, null)
      return {
        send: (assigned_to_id) =>
          request(app).patch(`/api/refining/orders/${order.id}`).send({ assigned_to_id }),
        ...ofSubject(c, 'refining_order', order.id),
      }
    },
  },
  {
    name: 'a new lead (POST /api/leads)',
    prepare: async (c) => {
      const count = async () =>
        (
          await c.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM leads.leads WHERE name = 'Assignee Probe'`
          )
        ).rows[0]!.n
      return {
        send: (assigned_to_id) => {
          const phone = aPhone()
          return request(app)
            .post('/api/leads')
            .send({
              name: 'Assignee Probe',
              phone,
              email: `${phone}@dorado.test`,
              priority: 'Medium',
              assigned_to_id,
            })
        },
        held: count,
        assignee: async (res) => res.body.assigned_to_id ?? null,
      }
    },
  },
  {
    name: 'a change to a lead (PATCH /api/leads/:id)',
    prepare: async (c) => {
      const lead = await aLead(c, { phone: aPhone() })
      return {
        send: (assigned_to_id) =>
          request(app).patch(`/api/leads/${lead.id}`).send({ assigned_to_id }),
        ...ofSubject(c, 'lead', lead.id),
      }
    },
  },
  {
    name: 'leads assigned in bulk (POST /api/leads/assign)',
    prepare: async (c) => {
      const lead = await aLead(c, { phone: aPhone() })
      return {
        send: (assigned_to_id) =>
          request(app)
            .post('/api/leads/assign')
            .send({ lead_ids: [lead.id], assigned_to_id }),
        ...ofSubject(c, 'lead', lead.id),
      }
    },
  },
  {
    name: 'a change to a customer (PATCH /api/users/:id)',
    prepare: async (c) => {
      const customer = await aUser(c)
      return {
        send: (assigned_to_id) =>
          request(app).patch(`/api/users/${customer.id}`).send({ assigned_to_id }),
        ...ofSubject(c, 'customer', customer.id),
      }
    },
  },
  ...(['lead', 'order', 'customer', 'refining_order'] as const).map((kind): Way => ({
    name: `${LABEL[kind]} assigned by hand (POST /api/crm/assignments)`,
    prepare: async (c) => {
      const id =
        kind === 'lead'
          ? (await aLead(c, { phone: aPhone() })).id
          : kind === 'order'
            ? (await anOrder(c, await aUser(c), { direction: 'purchase' })).id
            : kind === 'customer'
              ? (await aUser(c)).id
              : (await aRefinerOrder(c, null)).id
      return {
        send: (assigned_to_id) =>
          request(app)
            .post('/api/crm/assignments')
            .send({ subject_kind: kind, subject_id: id, assigned_to_id }),
        ...ofSubject(c, kind, id),
      }
    },
  })),
]

for (const way of WAYS) {
  test(`${way.name}: a customer or a disabled employee as the assignee answers 422 and writes nothing`, async () => {
    await inWorld(async (c) => {
      const w = await world(c)
      const attempt = await way.prepare(c, w)
      const before = JSON.stringify(await attempt.held())
      await as(
        w.owner,
        async () => {
          for (const [what, who] of [
            ['a customer', w.customer],
            ['a disabled employee', w.disabled],
          ] as const) {
            const res = await attempt.send(who.id)
            assert.equal(res.status, 422, `naming ${what} answered ${res.status}: ${res.text}`)
            assert.equal(
              JSON.stringify(await attempt.held()),
              before,
              `naming ${what} wrote something before it was refused`
            )
          }
        },
        'owner'
      )
    })
  })

  test(`${way.name}: an enabled employee, with or without a row in auth.employees, and an owner are accepted`, async () => {
    await inWorld(async (c) => {
      const w = await world(c)
      const attempt = await way.prepare(c, w)
      await as(
        w.owner,
        async () => {
          for (const [what, who] of [
            ['an enabled employee', w.enabled],
            ['an enabled employee with a row', w.withRow],
            ['another owner', w.anotherOwner],
          ] as const) {
            const res = await attempt.send(who.id)
            assert.ok(
              [200, 201].includes(res.status),
              `naming ${what} answered ${res.status}: ${res.text}`
            )
            assert.equal(
              await attempt.assignee(res),
              who.id,
              `naming ${what} left another assignee`
            )
          }
        },
        'owner'
      )
    })
  })
}

// A customer is never assigned to their own id: an employee or an owner who is
// also the subject of an assignment, by hand or through the user's own row.
test('a customer who is an employee or an owner is not assigned to their own id', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.owner,
      async () => {
        for (const person of [w.enabled, w.withRow, w.anotherOwner]) {
          const before = JSON.stringify(await heldBy(c, 'customer', person.id))
          const byHand = await request(app)
            .post('/api/crm/assignments')
            .send({ subject_kind: 'customer', subject_id: person.id, assigned_to_id: person.id })
          assert.equal(byHand.status, 422, `by hand answered ${byHand.status}: ${byHand.text}`)
          const byPatch = await request(app)
            .patch(`/api/users/${person.id}`)
            .send({ assigned_to_id: person.id })
          assert.equal(byPatch.status, 422, `by patch answered ${byPatch.status}: ${byPatch.text}`)
          assert.equal(
            JSON.stringify(await heldBy(c, 'customer', person.id)),
            before,
            'a refused assignment wrote something'
          )
        }
      },
      'owner'
    )
  })
})
