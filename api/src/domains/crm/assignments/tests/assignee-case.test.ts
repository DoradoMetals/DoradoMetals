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
import { aRefinerOrder, anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'

// An assignee named in upper case is the assignee the subject holds: no
// assignment row is written. A different assignee writes one row.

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
const COLUMN: Record<Kind, string> = {
  lead: 'lead_id',
  order: 'order_id',
  customer: 'user_id',
  refining_order: 'refining_order_id',
}

const rowsOf = async (c: PoolClient, kind: Kind, id: string) =>
  (
    await c.query<{ assigned_to_id: string | null }>(
      `SELECT assigned_to_id FROM crm.assignments WHERE ${COLUMN[kind]} = $1
        ORDER BY created_at, id`,
      [id]
    )
  ).rows

let counter = 0
const aPhone = (): string => `51255504${String(counter++).padStart(2, '0')}`

type Subject = { send: (assigned_to_id: string) => Promise<Response>; kind: Kind; id: string }
type Way = { name: string; make: (c: PoolClient, holder: string) => Promise<Subject> }

const WAYS: Way[] = [
  {
    name: 'a change to a lead (PATCH /api/leads/:id)',
    make: async (c, holder) => {
      const lead = await aLead(c, { phone: aPhone(), assigned_to_id: holder })
      return {
        kind: 'lead',
        id: lead.id,
        send: (assigned_to_id) =>
          request(app).patch(`/api/leads/${lead.id}`).send({ assigned_to_id }),
      }
    },
  },
  {
    name: 'leads assigned in bulk (POST /api/leads/assign)',
    make: async (c, holder) => {
      const lead = await aLead(c, { phone: aPhone(), assigned_to_id: holder })
      return {
        kind: 'lead',
        id: lead.id,
        send: (assigned_to_id) =>
          request(app)
            .post('/api/leads/assign')
            .send({ lead_ids: [lead.id], assigned_to_id }),
      }
    },
  },
  {
    name: 'a change to a customer (PATCH /api/users/:id)',
    make: async (c, holder) => {
      const customer = await aUser(c)
      await assignTo(c, 'auth.users', customer.id, holder)
      return {
        kind: 'customer',
        id: customer.id,
        send: (assigned_to_id) =>
          request(app).patch(`/api/users/${customer.id}`).send({ assigned_to_id }),
      }
    },
  },
  {
    name: 'a change to an order (PATCH /api/orders/:id)',
    make: async (c, holder) => {
      const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
      await assignTo(c, 'orders.orders', order.id, holder)
      return {
        kind: 'order',
        id: order.id,
        send: (assigned_to_id) =>
          request(app).patch(`/api/orders/${order.id}`).send({ assigned_to_id }),
      }
    },
  },
  {
    name: 'a change to a refiner order (PATCH /api/refining/orders/:id)',
    make: async (c, holder) => {
      const order = await aRefinerOrder(c, holder)
      return {
        kind: 'refining_order',
        id: order.id,
        send: (assigned_to_id) =>
          request(app).patch(`/api/refining/orders/${order.id}`).send({ assigned_to_id }),
      }
    },
  },
]

for (const way of WAYS) {
  test(`${way.name}: the present assignee, named in upper case, writes no assignment row`, async () => {
    await inWorld(async (c) => {
      const owner = await anOwner(c)
      const holder = await anEmployee(c)
      const subject = await way.make(c, holder.id)
      const upper = holder.id.toUpperCase()
      assert.notEqual(upper, holder.id, 'the fixture id has no letter to change')
      const before = await rowsOf(c, subject.kind, subject.id)

      await as(
        owner,
        async () => {
          const res = await subject.send(upper)
          assert.ok([200, 201].includes(res.status), `answered ${res.status}: ${res.text}`)
        },
        'owner'
      )

      assert.deepEqual(
        await rowsOf(c, subject.kind, subject.id),
        before,
        'naming the present assignee wrote an assignment row'
      )
    })
  })

  test(`${way.name}: the present assignee, named in lower case, writes no assignment row`, async () => {
    await inWorld(async (c) => {
      const owner = await anOwner(c)
      const holder = await anEmployee(c)
      const subject = await way.make(c, holder.id)
      const before = await rowsOf(c, subject.kind, subject.id)

      await as(
        owner,
        async () => {
          const res = await subject.send(holder.id)
          assert.ok([200, 201].includes(res.status), `answered ${res.status}: ${res.text}`)
        },
        'owner'
      )

      assert.deepEqual(await rowsOf(c, subject.kind, subject.id), before)
    })
  })

  test(`${way.name}: another assignee, named in upper case, writes one assignment row in lower case`, async () => {
    await inWorld(async (c) => {
      const owner = await anOwner(c)
      const holder = await anEmployee(c)
      const next = await anEmployee(c)
      const subject = await way.make(c, holder.id)
      const before = await rowsOf(c, subject.kind, subject.id)

      await as(
        owner,
        async () => {
          const res = await subject.send(next.id.toUpperCase())
          assert.ok([200, 201].includes(res.status), `answered ${res.status}: ${res.text}`)
        },
        'owner'
      )

      const after = await rowsOf(c, subject.kind, subject.id)
      assert.equal(after.length, before.length + 1, 'a change of assignee left no assignment row')
      assert.equal(
        after.filter((row) => row.assigned_to_id === next.id).length,
        1,
        'the new row does not name the assignee in lower case'
      )
    })
  })
}
