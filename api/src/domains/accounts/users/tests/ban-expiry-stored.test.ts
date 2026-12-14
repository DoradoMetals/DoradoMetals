import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aUser } from '#shared/testing/builders/index.ts'
import { anOwner } from '#shared/testing/roles.ts'
import * as authUsers from '#db/auth/users/repo.ts'
import * as rules from '#accounts/users/rules.ts'

// The database is the one judge of a ban. What a patch stores is what is
// judged: on the only owner who can sign in, a ban that the column holds as a
// time that has not passed answers 409 and leaves the row as it was, whatever
// way the time was written. With a second owner who can sign in, the same
// patch answers 200. A text the database cannot read as a time answers 400
// and writes nothing, on any user.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] })

const REASON = 'banned by the stored-expiry test'

// An instant one hour ago, written with an offset of +14:00. The column has no
// time zone, so the database drops the offset and keeps the digits, which
// read as a time 13 hours ahead.
const anHourAgoWithOffset = (): string =>
  new Date(Date.now() - 60 * 60 * 1000 + 14 * 60 * 60 * 1000).toISOString().replace('Z', '+14:00')

const SPELLINGS: [string, string][] = [
  ['infinity', 'infinity'],
  ['tomorrow', 'tomorrow'],
  ['a time with a zone name', '2099-01-01 00:00 America/Chicago'],
  ['a time with +00', '2099-01-01T00:00:00+00'],
  ['a past instant written with an offset the column drops', anHourAgoWithOffset()],
]

const UNREADABLE = ['', 'garbage']

async function theOnlyOwner(c: PoolClient) {
  const owner = await anOwner(c)
  await c.query(`UPDATE auth.users SET role = 'user' WHERE role = 'owner' AND id <> $1`, [owner.id])
  return owner
}

async function twoOwners(c: PoolClient) {
  const first = await theOnlyOwner(c)
  return { first, second: await anOwner(c) }
}

// The whole row, so "unchanged" means every column.
const rowOf = async (c: PoolClient, id: string): Promise<string> =>
  JSON.stringify((await c.query(`SELECT * FROM auth.users WHERE id = $1`, [id])).rows[0])

// Whether the database reads the text as a time that has not passed.
const readsAsAhead = async (c: PoolClient, text: string): Promise<boolean> =>
  (await c.query<{ ahead: boolean }>(`SELECT $1::timestamp > now() AS ahead`, [text])).rows[0]!
    .ahead

const ban = (id: string, ban_expires: string) =>
  request(app).patch(`/api/users/${id}`).send({ banned: true, ban_reason: REASON, ban_expires })

for (const [what, expires] of SPELLINGS) {
  test(`the only owner who can sign in is not banned until ${what}: 409 and the row is unchanged`, async () => {
    await inWorld(async (c) => {
      const only = await theOnlyOwner(c)
      assert.equal(await readsAsAhead(c, expires), true, 'the database does not read it as ahead')
      const before = await rowOf(c, only.id)
      await as(
        only,
        async () => {
          const res = await ban(only.id, expires)
          assert.equal(res.status, 409, `answered ${res.status}: ${res.text.slice(0, 120)}`)
        },
        'owner'
      )
      assert.equal(await rowOf(c, only.id), before, 'a refused ban changed the row')
      assert.deepEqual(await authUsers.ownersWhoCanSignIn(c), [only.id])
    })
  })

  test(`with a second owner who can sign in, an owner is banned until ${what}: 200`, async () => {
    await inWorld(async (c) => {
      const { first, second } = await twoOwners(c)
      await as(
        first,
        async () => {
          const res = await ban(first.id, expires)
          assert.equal(res.status, 200, `answered ${res.status}: ${res.text.slice(0, 120)}`)
          assert.equal(res.body.banned, true)
        },
        'owner'
      )
      assert.deepEqual(await authUsers.ownersWhoCanSignIn(c), [second.id])
    })
  })
}

for (const text of UNREADABLE) {
  test(`an expiry of ${JSON.stringify(text)} answers 400 and writes nothing, on a customer and on the only owner`, async () => {
    await inWorld(async (c) => {
      const only = await theOnlyOwner(c)
      const customer = await aUser(c)
      const customerBefore = await rowOf(c, customer.id)
      const ownerBefore = await rowOf(c, only.id)
      await as(
        only,
        async () => {
          const named = await ban(customer.id, text)
          assert.equal(
            named.status,
            400,
            `a ban answered ${named.status}: ${named.text.slice(0, 120)}`
          )
          const alone = await request(app)
            .patch(`/api/users/${customer.id}`)
            .send({ ban_expires: text })
          assert.equal(alone.status, 400, `an expiry alone answered ${alone.status}`)
          const owner = await ban(only.id, text)
          assert.equal(
            owner.status,
            400,
            `the owner answered ${owner.status}: ${owner.text.slice(0, 120)}`
          )
        },
        'owner'
      )
      assert.equal(
        await rowOf(c, customer.id),
        customerBefore,
        'a refused patch changed the customer'
      )
      assert.equal(await rowOf(c, only.id), ownerBefore, 'a refused patch changed the owner')
    })
  })
}

test('the rules hold no comparison of ban_expires with the clock', () => {
  assert.equal('bannedAfter' in rules, false, 'rules.bannedAfter is still exported')
})

// A text the database does not read as a time answers 400 whatever the reason
// it does not read it (a form it does not know, a day that does not exist, an
// offset or a zone it has no name for, a character it cannot hold), and the
// row is as it was.
const NOT_READ: [string, string][] = [
  ['an empty text', ''],
  ['a word that is no time', 'garbage'],
  ['a day that does not exist', '2026-02-30'],
  ['an offset of +25:00', '2099-01-01 00:00+25:00'],
  ['a zone name the database does not know', '2099-01-01 00:00 Mars/Olympus'],
  ['a text that holds a NUL', '2099-01-01\u0000'],
]

for (const [what, text] of NOT_READ) {
  test(`a ban whose expiry is ${what} answers 400 and writes nothing, on the only owner and on a customer`, async () => {
    await inWorld(async (c) => {
      const only = await theOnlyOwner(c)
      const customer = await aUser(c)
      const ownerBefore = await rowOf(c, only.id)
      const customerBefore = await rowOf(c, customer.id)
      await as(
        only,
        async () => {
          const named = await ban(customer.id, text)
          assert.equal(
            named.status,
            400,
            `the customer answered ${named.status}: ${named.text.slice(0, 120)}`
          )
          const owner = await ban(only.id, text)
          assert.equal(
            owner.status,
            400,
            `the owner answered ${owner.status}: ${owner.text.slice(0, 120)}`
          )
        },
        'owner'
      )
      assert.equal(await rowOf(c, customer.id), customerBefore, 'the customer row changed')
      assert.equal(await rowOf(c, only.id), ownerBefore, 'the owner row changed')
      assert.deepEqual(await authUsers.ownersWhoCanSignIn(c), [only.id])
    })
  })
}
