import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aLead, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, anAssignmentRule, assignTo } from '#shared/testing/roles.ts'
import * as assignments from '#crm/assignments/service.ts'

// Rulings 155/156, groups 4 and 5. crm.assignment_rules and
// crm.assignment_rule_members (migration 312) and the subject columns on
// crm.assignments (313) do not exist yet; these fail until they do.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

type Kind = 'lead' | 'order' | 'customer'

const autoAssign = (kind: Kind, id: string, tx: PoolClient) =>
  (
    assignments as unknown as Record<
      string,
      (k: Kind, i: string, t: PoolClient) => Promise<unknown>
    >
  ).autoAssign!(kind, id, tx)

const assigneeOf = async (c: PoolClient, table: string, id: string): Promise<string | null> => {
  const { rows } = await c.query<{ assigned_to_id: string | null }>(
    `SELECT assigned_to_id FROM ${table} WHERE id = $1`,
    [id]
  )
  return rows[0]!.assigned_to_id
}

const SUBJECT_COLUMN = { lead: 'lead_id', order: 'order_id', customer: 'user_id' } as const

const historyOf = async (c: PoolClient, kind: Kind, id: string) => {
  const { rows } = await c.query<{
    assigned_to_id: string | null
    rule_id: string | null
    created_by_id: string | null
  }>(
    `SELECT assigned_to_id, rule_id, created_by_id FROM crm.assignments
      WHERE ${SUBJECT_COLUMN[kind]} = $1 ORDER BY assigned_at, id`,
    [id]
  )
  return rows
}

test('autoAssign is exported by the assignments service', () => {
  assert.equal(typeof (assignments as Record<string, unknown>).autoAssign, 'function')
})

test('round_robin rotates over the rule members and wraps', async () => {
  await inPinnedTransaction(
    async (c) => {
      const [a, b, d] = [await anEmployee(c), await anEmployee(c), await anEmployee(c)]
      await anAssignmentRule(c, 'lead', 'round_robin', [a.id, b.id, d.id])
      const picked: (string | null)[] = []
      for (let i = 0; i < 4; i++) {
        const lead = await aLead(c)
        await autoAssign('lead', lead.id, c)
        picked.push(await assigneeOf(c, 'leads.leads', lead.id))
      }
      assert.equal(new Set(picked.slice(0, 3)).size, 3, `first lap repeated a member: ${picked}`)
      assert.deepEqual([a.id, b.id, d.id].sort(), [...picked.slice(0, 3)].sort())
      assert.equal(picked[3], picked[0], 'the fourth lead did not wrap to the first member')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('least_open picks the member with the fewest open subjects of that kind', async () => {
  await inPinnedTransaction(
    async (c) => {
      const busy = await anEmployee(c)
      const idle = await anEmployee(c)
      await anAssignmentRule(c, 'lead', 'least_open', [busy.id, idle.id])
      await aLead(c, { assigned_to_id: busy.id })
      await aLead(c, { assigned_to_id: busy.id })
      const lead = await aLead(c)
      await autoAssign('lead', lead.id, c)
      assert.equal(await assigneeOf(c, 'leads.leads', lead.id), idle.id)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('least_open counts open subjects of the rule kind only', async () => {
  await inPinnedTransaction(
    async (c) => {
      const holdsOrders = await anEmployee(c)
      const holdsNothing = await anEmployee(c)
      await anAssignmentRule(c, 'lead', 'least_open', [holdsOrders.id, holdsNothing.id])
      const customer = await aUser(c)
      const order = await anOrder(c, customer, { direction: 'purchase' })
      await assignTo(c, 'orders.orders', order.id, holdsOrders.id)
      await aLead(c, { assigned_to_id: holdsNothing.id })
      const lead = await aLead(c)
      await autoAssign('lead', lead.id, c)
      assert.equal(
        await assigneeOf(c, 'leads.leads', lead.id),
        holdsOrders.id,
        'open orders were counted against a lead rule'
      )
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('fixed picks the one member every time', async () => {
  await inPinnedTransaction(
    async (c) => {
      const only = await anEmployee(c)
      await anAssignmentRule(c, 'lead', 'fixed', [only.id])
      for (let i = 0; i < 3; i++) {
        const lead = await aLead(c)
        await autoAssign('lead', lead.id, c)
        assert.equal(await assigneeOf(c, 'leads.leads', lead.id), only.id)
      }
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('a disabled rule assigns nothing and writes no row', async () => {
  await inPinnedTransaction(
    async (c) => {
      const member = await anEmployee(c)
      await anAssignmentRule(c, 'lead', 'fixed', [member.id], false)
      const lead = await aLead(c)
      await autoAssign('lead', lead.id, c)
      assert.equal(await assigneeOf(c, 'leads.leads', lead.id), null)
      assert.deepEqual(await historyOf(c, 'lead', lead.id), [])
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('no rule for the kind assigns nothing', async () => {
  await inPinnedTransaction(
    async (c) => {
      const member = await anEmployee(c)
      await anAssignmentRule(c, 'order', 'fixed', [member.id])
      const lead = await aLead(c)
      await autoAssign('lead', lead.id, c)
      assert.equal(await assigneeOf(c, 'leads.leads', lead.id), null)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('every assignment writes a crm.assignments row with the actor id and the rule id', async () => {
  await inPinnedTransaction(
    async (c) => {
      const member = await anEmployee(c)
      const rule = await anAssignmentRule(c, 'lead', 'fixed', [member.id])
      const lead = await aLead(c)
      await autoAssign('lead', lead.id, c)
      const rows = await historyOf(c, 'lead', lead.id)
      assert.equal(rows.length, 1)
      assert.equal(rows[0]!.assigned_to_id, member.id)
      assert.equal(rows[0]!.rule_id, rule.id, 'the row does not name the rule that chose')
      assert.equal(rows[0]!.created_by_id, TEST_ACTOR.id, 'the row does not carry the actor')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('a customer rule assigns a customer and records a user_id row', async () => {
  await inPinnedTransaction(
    async (c) => {
      const member = await anEmployee(c)
      const rule = await anAssignmentRule(c, 'customer', 'fixed', [member.id])
      const customer = await aUser(c)
      await autoAssign('customer', customer.id, c)
      assert.equal(await assigneeOf(c, 'auth.users', customer.id), member.id)
      const rows = await historyOf(c, 'customer', customer.id)
      assert.equal(rows.length, 1)
      assert.equal(rows[0]!.rule_id, rule.id)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('an order rule assigns an order and records an order_id row', async () => {
  await inPinnedTransaction(
    async (c) => {
      const member = await anEmployee(c)
      const rule = await anAssignmentRule(c, 'order', 'fixed', [member.id])
      const customer = await aUser(c)
      const order = await anOrder(c, customer, { direction: 'purchase' })
      await autoAssign('order', order.id, c)
      assert.equal(await assigneeOf(c, 'orders.orders', order.id), member.id)
      const rows = await historyOf(c, 'order', order.id)
      assert.equal(rows.length, 1)
      assert.equal(rows[0]!.rule_id, rule.id)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('an order inherits the assignee of its customer, not the order rule', async () => {
  await inPinnedTransaction(
    async (c) => {
      const owner = await anEmployee(c)
      const ruled = await anEmployee(c)
      await anAssignmentRule(c, 'order', 'fixed', [ruled.id])
      const customer = await aUser(c)
      await assignTo(c, 'auth.users', customer.id, owner.id)
      const order = await anOrder(c, customer, { direction: 'purchase' })
      await autoAssign('order', order.id, c)
      assert.equal(await assigneeOf(c, 'orders.orders', order.id), owner.id)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('reassigning a customer does not move their existing orders', async () => {
  await inPinnedTransaction(
    async (c) => {
      const first = await anEmployee(c)
      const second = await anEmployee(c)
      const owner = await anOwner(c)
      const customer = await aUser(c)
      await assignTo(c, 'auth.users', customer.id, first.id)
      const order = await anOrder(c, customer, { direction: 'purchase' })
      await assignTo(c, 'orders.orders', order.id, first.id)
      await as(
        owner,
        async () => {
          const res = await request(app)
            .post('/api/crm/assignments')
            .send({ subject_kind: 'customer', subject_id: customer.id, assigned_to_id: second.id })
          assert.ok([200, 201].includes(res.status), `answered ${res.status}: ${res.text}`)
        },
        'owner'
      )
      assert.equal(await assigneeOf(c, 'auth.users', customer.id), second.id)
      assert.equal(await assigneeOf(c, 'orders.orders', order.id), first.id)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('creating a lead through the API with an enabled rule leaves it assigned', async () => {
  await inPinnedTransaction(
    async (c) => {
      const member = await anEmployee(c)
      const owner = await anOwner(c)
      const rule = await anAssignmentRule(c, 'lead', 'fixed', [member.id])
      await as(
        owner,
        async () => {
          const res = await request(app).post('/api/leads').send({
            name: 'Rule Lead',
            phone: '2145550101',
            email: 'rule-lead@dorado.test',
            priority: 'Medium',
          })
          assert.equal(res.status, 201, res.text)
          assert.equal(res.body.assigned_to_id, member.id)
          const rows = await historyOf(c, 'lead', res.body.id)
          assert.equal(rows.length, 1)
          assert.equal(rows[0]!.rule_id, rule.id)
        },
        'owner'
      )
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('converting a lead keeps the lead assignee on the new customer', async () => {
  await inPinnedTransaction(
    async (c) => {
      const keeper = await anEmployee(c)
      const ruled = await anEmployee(c)
      const owner = await anOwner(c)
      await anAssignmentRule(c, 'customer', 'fixed', [ruled.id])
      const lead = await aLead(c, { assigned_to_id: keeper.id })
      await as(
        owner,
        async () => {
          const res = await request(app).post(`/api/leads/${lead.id}/convert`).send({})
          assert.ok([200, 201].includes(res.status), res.text)
          assert.equal(res.body.assigned_to_id, keeper.id, 'conversion dropped the lead assignee')
          assert.equal(await assigneeOf(c, 'auth.users', res.body.id), keeper.id)
        },
        'owner'
      )
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('reassign by an owner writes a new row with no rule id and the owner as actor', async () => {
  await inPinnedTransaction(
    async (c) => {
      const first = await anEmployee(c)
      const second = await anEmployee(c)
      const owner = await anOwner(c)
      const lead = await aLead(c, { assigned_to_id: first.id })
      await as(
        owner,
        async () => {
          const res = await request(app)
            .post('/api/crm/assignments')
            .send({ subject_kind: 'lead', subject_id: lead.id, assigned_to_id: second.id })
          assert.ok([200, 201].includes(res.status), `answered ${res.status}: ${res.text}`)
        },
        'owner'
      )
      assert.equal(await assigneeOf(c, 'leads.leads', lead.id), second.id)
      const rows = await historyOf(c, 'lead', lead.id)
      const last = rows[rows.length - 1]!
      assert.equal(last.assigned_to_id, second.id)
      assert.equal(last.rule_id, null, 'a manual assignment must carry no rule id')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('round_robin never picks a disabled employee', async () => {
  await inPinnedTransaction(
    async (c) => {
      const [a, b] = [await anEmployee(c), await anEmployee(c)]
      await c.query(`INSERT INTO auth.employees (user_id, enabled) VALUES ($1, false)`, [b.id])
      await anAssignmentRule(c, 'lead', 'round_robin', [a.id, b.id])
      for (let i = 0; i < 3; i++) {
        const lead = await aLead(c)
        await autoAssign('lead', lead.id, c)
        assert.equal(
          await assigneeOf(c, 'leads.leads', lead.id),
          a.id,
          'a disabled employee was picked'
        )
      }
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

// Decision D2 and ruling 156: when no parent assignee and no rule picks, the
// employee who creates the subject holds it, and that is an assignment too.
test('an order with no parent assignee and no rule goes to its employee creator, with one row and no rule', async () => {
  await inPinnedTransaction(
    async (c) => {
      const creator = await anEmployee(c)
      await c.query(`UPDATE crm.assignment_rules SET enabled = false WHERE subject_kind = 'order'`)
      const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
      const made = await assignments.autoAssign('order', order.id, c, null, creator.id)
      assert.equal(made?.assigned_to_id, creator.id)
      assert.equal(await assigneeOf(c, 'orders.orders', order.id), creator.id)
      const rows = await historyOf(c, 'order', order.id)
      assert.equal(rows.length, 1, 'the fallback left no crm.assignments row')
      assert.equal(rows[0]!.assigned_to_id, creator.id)
      assert.equal(rows[0]!.rule_id, null)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('the employee creator is the last resort: the customer assignee and an enabled rule both come first', async () => {
  await inPinnedTransaction(
    async (c) => {
      const creator = await anEmployee(c)
      const holder = await anEmployee(c)
      const ruled = await anEmployee(c)
      await c.query(`UPDATE crm.assignment_rules SET enabled = false WHERE subject_kind = 'order'`)
      const held = await aUser(c)
      await assignTo(c, 'auth.users', held.id, holder.id)
      const inherited = await anOrder(c, held, { direction: 'purchase' })
      await assignments.autoAssign('order', inherited.id, c, null, creator.id)
      assert.equal(await assigneeOf(c, 'orders.orders', inherited.id), holder.id)

      const rule = await anAssignmentRule(c, 'order', 'fixed', [ruled.id])
      const picked = await anOrder(c, await aUser(c), { direction: 'purchase' })
      await assignments.autoAssign('order', picked.id, c, null, creator.id)
      assert.equal(await assigneeOf(c, 'orders.orders', picked.id), ruled.id)
      const rows = await historyOf(c, 'order', picked.id)
      assert.equal(rows.length, 1)
      assert.equal(rows[0]!.rule_id, rule.id)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

// S4: work is assigned to staff; a customer is not staff.
test('an owner naming a customer as the assignee in a bulk lead assign is refused and moves no lead', async () => {
  await inPinnedTransaction(
    async (c) => {
      const owner = await anOwner(c)
      const customer = await aUser(c)
      const lead = await aLead(c, { phone: '5125550171' })
      await as(
        owner,
        async () => {
          const refused = await request(app)
            .post('/api/leads/assign')
            .send({ lead_ids: [lead.id], assigned_to_id: customer.id })
          assert.ok(
            [400, 422].includes(refused.status),
            `answered ${refused.status}: ${refused.text}`
          )
        },
        'owner'
      )
      assert.equal(
        await assigneeOf(c, 'leads.leads', lead.id),
        null,
        'a refused assign moved a lead'
      )
      assert.deepEqual(await historyOf(c, 'lead', lead.id), [])
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})
