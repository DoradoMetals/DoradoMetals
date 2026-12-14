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
import { anOwner } from '#shared/testing/roles.ts'
import { recordStatements, transactionsIn } from '#shared/testing/statement-log.ts'

// Round 5, rule 5: the last-owner rule holds by itself. The owners are read
// FOR UPDATE, after BEGIN and before the role write, on the connection that
// writes the role, so two role changes that each leave "someone else" as the
// owner cannot both go through. A second connection cannot show this here
// (every test runs in one transaction that is rolled back), so these tests
// read the statements the request sent, in order, and the connection each used.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] })

const ROUTES: [string, (id: string, role: string) => Promise<Response>][] = [
  [
    'PATCH /api/employees/:id',
    (id, role) => request(app).patch(`/api/employees/${id}`).send({ role }),
  ],
  ['PATCH /api/users/:id', (id, role) => request(app).patch(`/api/users/${id}`).send({ role })],
]

const READS_OWNERS = (sql: string) =>
  /\bauth\.users\b/i.test(sql) &&
  /'owner'/i.test(sql) &&
  /\bSELECT\b/i.test(sql) &&
  !/^\s*(--[^\n]*\n\s*)*(INSERT|UPDATE|DELETE)\b/i.test(sql)
const WRITES_ROLE = (sql: string) => /UPDATE\s+auth\.users\s+SET\b[\s\S]*\brole\s*=/i.test(sql)

// Every read of the owners that is FOR UPDATE, inside a transaction, on the
// connection that began it.
const lockedReadsOf = (log: string[], via: string[]) =>
  transactionsIn(log).flatMap((span) =>
    log
      .map((sql, at) => ({ sql, at }))
      .filter(
        ({ sql, at }) =>
          at > span.from &&
          at < span.to &&
          via[at] === via[span.from] &&
          READS_OWNERS(sql) &&
          /FOR\s+UPDATE/i.test(sql)
      )
      .map(({ at }) => ({ at, span }))
  )

// The only owner there is, as far as this transaction can see, and one more.
async function twoOwners(c: PoolClient) {
  const first = await anOwner(c)
  await c.query(`UPDATE auth.users SET role = 'user' WHERE role = 'owner' AND id <> $1`, [first.id])
  return { first, second: await anOwner(c) }
}

async function theOnlyOwner(c: PoolClient) {
  const owner = await anOwner(c)
  await c.query(`UPDATE auth.users SET role = 'user' WHERE role = 'owner' AND id <> $1`, [owner.id])
  return owner
}

for (const [route, patch] of ROUTES) {
  test(`${route}: the owners are read FOR UPDATE after BEGIN and before the role write, on the connection that writes it`, async () => {
    await inWorld(async (c) => {
      const { first } = await twoOwners(c)
      const log: string[] = []
      const via: string[] = []
      const stop = recordStatements(log, via)
      try {
        await as(
          first,
          async () => {
            const res = await patch(first.id, 'employee')
            assert.equal(
              res.status,
              200,
              `stepping down with a second owner answered ${res.status}: ${res.text}`
            )
          },
          'owner'
        )
      } finally {
        stop()
      }
      const write = log.findIndex(WRITES_ROLE)
      assert.ok(write >= 0, 'no role was written')
      const span = transactionsIn(log).find(({ from, to }) => from < write && write < to)
      assert.ok(span, 'the role was written outside a transaction')
      assert.equal(span.ended, 'COMMIT', 'the transaction that wrote the role did not commit')
      assert.equal(
        via[write],
        via[span.from],
        'the role was written on another connection than BEGIN'
      )
      assert.ok(
        log.some((sql, at) => at > span.from && at < write && READS_OWNERS(sql)),
        'the owners were not read between BEGIN and the role write'
      )
      assert.ok(
        lockedReadsOf(log, via).some(({ at, span: held }) => at < write && held.from === span.from),
        'the owners were not read FOR UPDATE between BEGIN and the role write, on the connection that began the transaction'
      )
    })
  })

  test(`${route}: the only owner is refused inside the transaction that locked the owners, with no role written`, async () => {
    await inWorld(async (c) => {
      const only = await theOnlyOwner(c)
      const log: string[] = []
      const via: string[] = []
      const stop = recordStatements(log, via)
      try {
        await as(
          only,
          async () => {
            const res = await patch(only.id, 'employee')
            assert.equal(
              res.status,
              409,
              `the only owner stepping down answered ${res.status}: ${res.text}`
            )
          },
          'owner'
        )
      } finally {
        stop()
      }
      const locked = lockedReadsOf(log, via)
      assert.ok(
        locked.length > 0,
        'the owners were not read FOR UPDATE inside a transaction before the refusal'
      )
      assert.ok(
        locked.every(({ span }) => span.ended === 'ROLLBACK'),
        'the refusal was not made inside the transaction that locked the owners'
      )
      assert.equal(log.findIndex(WRITES_ROLE), -1, 'a refused role change wrote a role')
    })
  })
}
