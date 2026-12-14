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
import { afterStatement, recordStatements, transactionsIn } from '#shared/testing/statement-log.ts'
import * as authUsers from '#db/auth/users/repo.ts'

// A patch to a user that names `banned` or `ban_expires` takes the lock on the
// owners before it reads the user's row. After the write, in the same
// transaction, it reads the owners who can sign in again and refuses when none
// is left. A second connection cannot show this here (every test runs in one
// transaction that is rolled back), so the first tests read the statements the
// request sent, in order, and the connection each used; the last test puts a
// ban between the request's read of the row and its write.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] })

const REASON = 'banned by the lock-order test'
const DAY = 24 * 60 * 60 * 1000

const READS_OWNERS = (sql: string) =>
  /\bauth\.users\b/i.test(sql) &&
  /'owner'/i.test(sql) &&
  /\bSELECT\b/i.test(sql) &&
  !/^\s*(--[^\n]*\n\s*)*(INSERT|UPDATE|DELETE)\b/i.test(sql)
const LOCKS_OWNERS = (sql: string) => READS_OWNERS(sql) && /FOR\s+UPDATE/i.test(sql)
const READS_THE_ROW = (sql: string) =>
  !READS_OWNERS(sql) &&
  /\bSELECT\b/i.test(sql) &&
  !/^\s*(--[^\n]*\n\s*)*(INSERT|UPDATE|DELETE)\b/i.test(sql) &&
  /\bFROM\s+auth\.users\b/i.test(sql) &&
  /\bWHERE\s+(u\.)?id\s*=\s*\$1\b/i.test(sql)
const WRITES_THE_BAN = (sql: string) =>
  /UPDATE\s+auth\.users\s+SET\b[\s\S]*(\bbanned\b|"banExpires")/i.test(sql)

async function theOnlyOwner(c: PoolClient) {
  const owner = await anOwner(c)
  await c.query(`UPDATE auth.users SET role = 'user' WHERE role = 'owner' AND id <> $1`, [owner.id])
  return owner
}

type Shape = {
  what: string
  status: number
  ended: 'COMMIT' | 'ROLLBACK'
  // The caller, the user patched and the body, in a world this builds.
  build: (c: PoolClient) => Promise<{ caller: { id: string }; id: string; body: object }>
}

const SHAPES: Shape[] = [
  {
    what: 'an owner banned for a day, with a second owner who can sign in',
    status: 200,
    ended: 'COMMIT',
    build: async (c) => {
      const first = await theOnlyOwner(c)
      await anOwner(c)
      return {
        caller: first,
        id: first.id,
        body: {
          banned: true,
          ban_reason: REASON,
          ban_expires: new Date(Date.now() + DAY).toISOString(),
        },
      }
    },
  },
  {
    what: 'the only owner banned for a day',
    status: 409,
    ended: 'ROLLBACK',
    build: async (c) => {
      const only = await theOnlyOwner(c)
      return {
        caller: only,
        id: only.id,
        body: {
          banned: true,
          ban_reason: REASON,
          ban_expires: new Date(Date.now() + DAY).toISOString(),
        },
      }
    },
  },
  {
    what: 'a customer banned with no expiry',
    status: 200,
    ended: 'COMMIT',
    build: async (c) => {
      const owner = await theOnlyOwner(c)
      const customer = await aUser(c)
      return {
        caller: owner,
        id: customer.id,
        body: { banned: true, ban_reason: REASON },
      }
    },
  },
  {
    what: 'a customer given an expiry alone',
    status: 200,
    ended: 'COMMIT',
    build: async (c) => {
      const owner = await theOnlyOwner(c)
      const customer = await aUser(c)
      return { caller: owner, id: customer.id, body: { ban_expires: null } }
    },
  },
  {
    what: 'a customer unbanned',
    status: 200,
    ended: 'COMMIT',
    build: async (c) => {
      const owner = await theOnlyOwner(c)
      const customer = await aUser(c)
      await c.query(`UPDATE auth.users SET banned = true, "banReason" = $2 WHERE id = $1`, [
        customer.id,
        REASON,
      ])
      return { caller: owner, id: customer.id, body: { banned: false } }
    },
  },
]

for (const shape of SHAPES) {
  test(`${shape.what}: the owners are locked before the user's row is read, and read again after the write, on one connection`, async () => {
    await inWorld(async (c) => {
      const { caller, id, body } = await shape.build(c)
      const log: string[] = []
      const via: string[] = []
      const stop = recordStatements(log, via)
      try {
        await as(
          caller,
          async () => {
            const res = await request(app).patch(`/api/users/${id}`).send(body)
            assert.equal(
              res.status,
              shape.status,
              `answered ${res.status}: ${res.text.slice(0, 120)}`
            )
          },
          'owner'
        )
      } finally {
        stop()
      }
      const write = log.findIndex(WRITES_THE_BAN)
      assert.ok(write >= 0, 'no ban fact was written')
      const span = transactionsIn(log).find(({ from, to }) => from < write && write < to)
      assert.ok(span, 'the ban was written outside a transaction')
      assert.equal(span.ended, shape.ended, `the transaction ended in ${span.ended}`)
      const inSpan = (at: number) => at > span.from && at < span.to && via[at] === via[span.from]
      assert.equal(
        via[write],
        via[span.from],
        'the ban was written on another connection than BEGIN'
      )

      const lock = log.findIndex((sql, at) => inSpan(at) && LOCKS_OWNERS(sql))
      const row = log.findIndex((sql, at) => inSpan(at) && READS_THE_ROW(sql))
      assert.ok(lock >= 0, 'the owners were not locked inside the transaction')
      assert.ok(row >= 0, "the user's row was not read inside the transaction")
      assert.ok(lock < row, "the user's row was read before the owners were locked")
      assert.ok(lock < write, 'the owners were locked after the ban was written')
      assert.ok(
        log.some((sql, at) => inSpan(at) && at > write && READS_OWNERS(sql)),
        'the owners who can sign in were not read again after the write, inside the transaction'
      )
    })
  })
}

test('a patch that read the row before a ban landed, and writes after it, answers 409 and leaves an owner who can sign in', async () => {
  await inWorld(async (c) => {
    const only = await theOnlyOwner(c)
    // The ban another request writes between this one's read of the row and
    // its write: a ban whose expiry has already passed, which is accepted on
    // its own, since an owner whose ban is over is counted.
    const anotherBan = async () => {
      await c.query(
        `UPDATE auth.users SET banned = true, "banReason" = $2, "banExpires" = now() - interval '1 day'
          WHERE id = $1`,
        [only.id, REASON]
      )
    }
    let written = false
    const hook = afterStatement((sql, { inTransaction }) => {
      if (WRITES_THE_BAN(sql)) written = true
      return inTransaction && !written && READS_THE_ROW(sql)
    }, anotherBan)
    try {
      await as(
        only,
        async () => {
          const res = await request(app).patch(`/api/users/${only.id}`).send({ ban_expires: null })
          assert.ok(hook.ran(), "the request did not read the user's row before it wrote")
          assert.equal(
            res.status,
            409,
            `a patch that ends a ban on the only owner answered ${res.status}: ${res.text.slice(0, 120)}`
          )
        },
        'owner'
      )
    } finally {
      hook.stop()
    }
    assert.deepEqual(
      await authUsers.ownersWhoCanSignIn(c),
      [only.id],
      'no owner can sign in after the refused patch'
    )
  })
})
