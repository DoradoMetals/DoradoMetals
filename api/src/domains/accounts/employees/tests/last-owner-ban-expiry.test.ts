import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { anOwner } from '#shared/testing/roles.ts'

// The last-owner rule counts owners who can sign in. A ban with no expiry, or
// an expiry still ahead, keeps an owner out; a ban whose expiry has passed
// does not, so that owner is counted.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] })

const DAY = '1 day'
const REASON = 'banned by the last-owner expiry test'

async function theOnlyOwner(c: PoolClient) {
  const owner = await anOwner(c)
  await c.query(`UPDATE auth.users SET role = 'user' WHERE role = 'owner' AND id <> $1`, [owner.id])
  return owner
}

// An owner banned until a day ago (`'-'`) or a day from now (`'+'`).
async function aBannedOwner(c: PoolClient, until: '-' | '+') {
  const owner = await anOwner(c)
  await c.query(
    `UPDATE auth.users
        SET banned = true, "banReason" = $2, "banExpires" = now() ${until} $3::interval
      WHERE id = $1`,
    [owner.id, REASON, DAY]
  )
  return owner
}

const stepDown = (id: string) => request(app).patch(`/api/users/${id}`).send({ role: 'employee' })

const roleOf = async (c: PoolClient, id: string): Promise<string | null> =>
  (await c.query<{ role: string | null }>(`SELECT role FROM auth.users WHERE id = $1`, [id]))
    .rows[0]!.role

test('an owner whose ban has expired is counted: the other owner may step down', async () => {
  await inWorld(async (c) => {
    const first = await theOnlyOwner(c)
    const second = await aBannedOwner(c, '-')
    await as(
      first,
      async () => {
        const res = await stepDown(first.id)
        assert.equal(
          res.status,
          200,
          `stepping down beside an expired ban answered ${res.status}: ${res.text}`
        )
        assert.equal(await roleOf(c, first.id), 'employee')
        assert.equal(await roleOf(c, second.id), 'owner')
      },
      'owner'
    )
  })
})

test('an owner banned until a later date is not counted: the other owner does not step down', async () => {
  await inWorld(async (c) => {
    const first = await theOnlyOwner(c)
    await aBannedOwner(c, '+')
    await as(
      first,
      async () => {
        const res = await stepDown(first.id)
        assert.equal(
          res.status,
          409,
          `stepping down beside a running ban answered ${res.status}: ${res.text}`
        )
        assert.equal(await roleOf(c, first.id), 'owner')
      },
      'owner'
    )
  })
})

test('a ban whose expiry has passed is no ban, and a ban whose expiry is ahead is one', async () => {
  await inWorld(async (c) => {
    const only = await theOnlyOwner(c)
    const day = 24 * 60 * 60 * 1000
    await as(
      only,
      async () => {
        const ahead = await request(app)
          .patch(`/api/users/${only.id}`)
          .send({
            banned: true,
            ban_reason: REASON,
            ban_expires: new Date(Date.now() + day).toISOString(),
          })
        assert.equal(
          ahead.status,
          409,
          `banning the only owner for a day answered ${ahead.status}: ${ahead.text}`
        )
        const passed = await request(app)
          .patch(`/api/users/${only.id}`)
          .send({
            banned: true,
            ban_reason: REASON,
            ban_expires: new Date(Date.now() - day).toISOString(),
          })
        assert.equal(
          passed.status,
          200,
          `a ban already over answered ${passed.status}: ${passed.text}`
        )
      },
      'owner'
    )
  })
})
