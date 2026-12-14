import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import pool from '#pool'
import type { PoolClient } from 'pg'
import {
  mockSessions,
  restoreSessions,
  as,
  asAdmin,
  asUser,
  anonymous,
} from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aUser } from '#shared/testing/builders/index.ts'
import { anOwner } from '#shared/testing/roles.ts'
import { aSessionRow } from '#accounts/auth/tests/harness.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

test('banning without a reason is refused', async () => {
  await inPinnedTransaction(
    async (client) => {
      const customer = await aUser(client)
      const res = await asAdmin(TEST_ACTOR, () =>
        request(app).patch(`/api/users/${customer.id}`).send({ banned: true })
      )
      assert.equal(res.status, 422, JSON.stringify(res.body))
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

test('banning with a reason sets the ban facts, and unbanning needs no reason', async () => {
  await inPinnedTransaction(
    async (client) => {
      const customer = await aUser(client)

      const banned = await asAdmin(TEST_ACTOR, () =>
        request(app)
          .patch(`/api/users/${customer.id}`)
          .send({ banned: true, ban_reason: 'chargebacks on two orders' })
      )
      assert.equal(banned.status, 200, JSON.stringify(banned.body))
      assert.equal(banned.body.banned, true)
      assert.equal(banned.body.ban_reason, 'chargebacks on two orders')

      const unbanned = await asAdmin(TEST_ACTOR, () =>
        request(app).patch(`/api/users/${customer.id}`).send({ banned: false })
      )
      assert.equal(unbanned.status, 200, JSON.stringify(unbanned.body))
      assert.equal(unbanned.body.banned, false)
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

test('assigned_to is a patchable fact, and the move is kept as a row', async () => {
  await inPinnedTransaction(
    async (client) => {
      const customer = await aUser(client)
      const staff = await anOwner(client)
      const res = await asAdmin(TEST_ACTOR, () =>
        request(app).patch(`/api/users/${customer.id}`).send({ assigned_to_id: staff.id })
      )
      assert.equal(res.status, 200, JSON.stringify(res.body))
      assert.equal(res.body.assigned_to_id, staff.id)

      const { rows } = await client.query(
        `SELECT assigned_to_id, created_by_id FROM crm.assignments WHERE user_id = $1`,
        [customer.id]
      )
      assert.equal(rows.length, 1, 'the assignment left no row behind')
      assert.equal(rows[0].assigned_to_id, staff.id)
      assert.equal(rows[0].created_by_id, TEST_ACTOR.id, 'the trigger did not stamp the actor')
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

test('a patch that resends the same assignee writes no second assignment row', async () => {
  await inPinnedTransaction(
    async (client) => {
      const customer = await aUser(client)
      const staff = await anOwner(client)
      const patch = () =>
        asAdmin(TEST_ACTOR, () =>
          request(app).patch(`/api/users/${customer.id}`).send({ assigned_to_id: staff.id })
        )
      await patch()
      await patch()

      const { rows } = await client.query(
        `SELECT count(*)::int AS n FROM crm.assignments WHERE user_id = $1`,
        [customer.id]
      )
      assert.equal(rows[0].n, 1, 'an unchanged assignee was recorded twice')
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

test('notes is no longer a patchable column - a note is a row', async () => {
  await inPinnedTransaction(
    async (client) => {
      const customer = await aUser(client)
      const res = await asAdmin(TEST_ACTOR, () =>
        request(app).patch(`/api/users/${customer.id}`).send({ notes: 'should not land' })
      )
      assert.equal(res.status, 400, JSON.stringify(res.body))
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

test('an unknown key in the patch is refused', async () => {
  await inPinnedTransaction(
    async (client) => {
      const customer = await aUser(client)
      const res = await asAdmin(TEST_ACTOR, () =>
        request(app).patch(`/api/users/${customer.id}`).send({ dorado_funds: 1000 })
      )
      assert.equal(res.status, 400, JSON.stringify(res.body))
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

test('a non-admin cannot patch a customer', async () => {
  await inPinnedTransaction(
    async (client) => {
      const customer = await aUser(client)

      const asCustomer = await asUser({ id: customer.id, role: 'user' }, () =>
        request(app).patch(`/api/users/${customer.id}`).send({ banned: true, ban_reason: 'nope' })
      )
      assert.ok([401, 403].includes(asCustomer.status))

      const asAnon = await anonymous(() =>
        request(app).patch(`/api/users/${customer.id}`).send({ banned: true, ban_reason: 'nope' })
      )
      assert.ok([401, 403].includes(asAnon.status))
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

test('the list and single-user reads carry the new fields', async () => {
  await inPinnedTransaction(
    async () => {
      const res = await asAdmin(TEST_ACTOR, () => request(app).get('/api/users'))
      assert.equal(res.status, 200)
      assert.ok(res.body.length > 0)
      for (const field of [
        'orders_count',
        'open_orders_count',
        'last_contact',
        'banned',
        'ban_reason',
        'ban_expires',
        'assigned_to_id',
        'notes',
        'deletion_requested_at',
        'customer_state',
      ]) {
        assert.ok(field in res.body[0], `the admin list is missing ${field}`)
      }
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

const REASON = 'banned by the session test'
const DAY = 24 * 60 * 60 * 1000

const sessionIdsOf = async (client: PoolClient, user_id: string): Promise<string[]> => {
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM auth.sessions WHERE "userId" = $1`,
    [user_id]
  )
  return rows.map((row) => row.id).sort()
}

const patchAsAdmin = (id: string, body: object) =>
  asAdmin(TEST_ACTOR, () => request(app).patch(`/api/users/${id}`).send(body))

test('banning a user ends every session of theirs and no session of anyone else', async () => {
  await inPinnedTransaction(
    async (client) => {
      const customer = await aUser(client)
      const bystander = await aUser(client)
      await aSessionRow(client, customer.id)
      await aSessionRow(client, customer.id, 30)
      const kept = await aSessionRow(client, bystander.id)
      assert.equal((await sessionIdsOf(client, customer.id)).length, 2)

      const res = await patchAsAdmin(customer.id, { banned: true, ban_reason: REASON })

      assert.equal(res.status, 200, JSON.stringify(res.body))
      assert.deepEqual(await sessionIdsOf(client, customer.id), [])
      assert.deepEqual(await sessionIdsOf(client, bystander.id), [kept])
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

test('a ban with an expiry that has not passed ends every session of the user', async () => {
  await inPinnedTransaction(
    async (client) => {
      const customer = await aUser(client)
      await aSessionRow(client, customer.id)
      await aSessionRow(client, customer.id, 30)

      const res = await patchAsAdmin(customer.id, {
        banned: true,
        ban_reason: REASON,
        ban_expires: new Date(Date.now() + DAY).toISOString(),
      })

      assert.equal(res.status, 200, JSON.stringify(res.body))
      assert.deepEqual(await sessionIdsOf(client, customer.id), [])
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

test('banning a user who holds no session answers 200', async () => {
  await inPinnedTransaction(
    async (client) => {
      const customer = await aUser(client)

      const res = await patchAsAdmin(customer.id, { banned: true, ban_reason: REASON })

      assert.equal(res.status, 200, JSON.stringify(res.body))
      assert.equal(res.body.banned, true)
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

test('a patch that sets banned to false ends no session', async () => {
  await inPinnedTransaction(
    async (client) => {
      const customer = await aUser(client)
      await client.query(`UPDATE auth.users SET banned = true, "banReason" = $2 WHERE id = $1`, [
        customer.id,
        REASON,
      ])
      const first = await aSessionRow(client, customer.id)
      const second = await aSessionRow(client, customer.id, 30)

      const res = await patchAsAdmin(customer.id, { banned: false })

      assert.equal(res.status, 200, JSON.stringify(res.body))
      assert.deepEqual(await sessionIdsOf(client, customer.id), [first, second].sort())
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

test('a patch that does not set banned to true ends no session', async () => {
  await inPinnedTransaction(
    async (client) => {
      const customer = await aUser(client)
      const staff = await anOwner(client)
      const first = await aSessionRow(client, customer.id)
      const second = await aSessionRow(client, customer.id, 30)

      const assigned = await patchAsAdmin(customer.id, { assigned_to_id: staff.id })
      assert.equal(assigned.status, 200, JSON.stringify(assigned.body))
      const expiry = await patchAsAdmin(customer.id, { ban_expires: null })
      assert.equal(expiry.status, 200, JSON.stringify(expiry.body))

      assert.deepEqual(await sessionIdsOf(client, customer.id), [first, second].sort())
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})

test('a ban that the last-owner rule refuses leaves the sessions of the user', async () => {
  await inPinnedTransaction(
    async (client) => {
      const only = await anOwner(client)
      await client.query(`UPDATE auth.users SET role = 'user' WHERE role = 'owner' AND id <> $1`, [
        only.id,
      ])
      const first = await aSessionRow(client, only.id)
      const second = await aSessionRow(client, only.id, 30)

      const res = await as(
        only,
        () =>
          request(app).patch(`/api/users/${only.id}`).send({ banned: true, ban_reason: REASON }),
        'owner'
      )

      assert.equal(res.status, 409, JSON.stringify(res.body))
      assert.deepEqual(await sessionIdsOf(client, only.id), [first, second].sort())
    },
    { lock: LOCKS.USERS, actor: TEST_ACTOR.id }
  )
})
