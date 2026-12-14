import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aUser, aNote } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo, listOf } from '#shared/testing/roles.ts'
import type { PoolClient } from 'pg'

// Ruling 155: customers are scoped by auth.users.assigned_to_id.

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
  const mine = await aUser(c)
  const theirs = await aUser(c)
  const nobodys = await aUser(c)
  await assignTo(c, 'auth.users', mine.id, me.id)
  await assignTo(c, 'auth.users', theirs.id, other.id)
  return { me, owner, mine, theirs, nobodys }
}

test('an employee listing customers gets only the customers assigned to them', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, mine, theirs, nobodys } = await world(c)
    await as(
      me,
      async () => {
        const res = await request(app).get('/api/users')
        assert.equal(res.status, 200, res.text)
        const ids = listOf(res.body).map((u) => u.id)
        assert.ok(ids.includes(mine.id), 'the employee lost their own customer')
        assert.ok(!ids.includes(theirs.id), "the employee saw a colleague's customer")
        assert.ok(!ids.includes(nobodys.id), 'the employee saw an unassigned customer')
      },
      'employee'
    )
  }, OPTIONS)
})

test('an owner listing customers gets all of them, unassigned included', async () => {
  await inPinnedTransaction(async (c) => {
    const { owner, mine, theirs, nobodys } = await world(c)
    await as(
      owner,
      async () => {
        const res = await request(app).get('/api/users')
        assert.equal(res.status, 200, res.text)
        const ids = listOf(res.body).map((u) => u.id)
        for (const user of [mine, theirs, nobodys]) assert.ok(ids.includes(user.id))
      },
      'owner'
    )
  }, OPTIONS)
})

test('an employee reading a customer not assigned to them gets 403; one assigned, 200', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, mine, theirs, nobodys } = await world(c)
    await as(
      me,
      async () => {
        assert.equal((await request(app).get(`/api/users/${mine.id}`)).status, 200)
        assert.equal((await request(app).get(`/api/users/${theirs.id}`)).status, 403)
        assert.equal((await request(app).get(`/api/users/${nobodys.id}`)).status, 403)
      },
      'employee'
    )
  }, OPTIONS)
})

test('the timeline and notes of a customer follow the customer', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, mine, theirs } = await world(c)
    await aNote(c, { user_id: mine.id })
    await as(
      me,
      async () => {
        const allowed = await request(app).get(`/api/customers/${mine.id}/timeline`)
        assert.equal(allowed.status, 200, allowed.text)
        const refused = await request(app).get(`/api/customers/${theirs.id}/timeline`)
        assert.equal(
          refused.status,
          403,
          `timeline of an unassigned customer answered ${refused.status}`
        )
        const notes = await request(app).get('/api/notes').query({ user_id: theirs.id })
        assert.equal(notes.status, 403, `notes of an unassigned customer answered ${notes.status}`)
      },
      'employee'
    )
  }, OPTIONS)
})

test('the activity feed shows an employee only the customers assigned to them; an owner, all', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, owner, mine, theirs } = await world(c)
    await aNote(c, { user_id: mine.id })
    await aNote(c, { user_id: theirs.id })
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
        assert.ok(ids.includes(mine.id), 'the employee lost activity on their own customer')
        assert.ok(!ids.includes(theirs.id), "the employee saw activity on a colleague's customer")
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

test('search finds an employee only the customers assigned to them; an owner, all', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, owner, mine, theirs, nobodys } = await world(c)
    const prefix = `zqroles${Date.now()}`
    for (const [user, n] of [
      [mine, 1],
      [theirs, 2],
      [nobodys, 3],
    ] as const) {
      await c.query(`UPDATE auth.users SET name = $2 WHERE id = $1`, [user.id, `${prefix} ${n}`])
    }
    const found = async () =>
      ((await request(app).get('/api/search').query({ q: prefix })).body as { id: string }[]).map(
        (r) => r.id
      )
    await as(
      me,
      async () => {
        assert.deepEqual(await found(), [mine.id])
      },
      'employee'
    )
    await as(
      owner,
      async () => {
        assert.deepEqual((await found()).sort(), [mine.id, theirs.id, nobodys.id].sort())
      },
      'owner'
    )
  }, OPTIONS)
})
