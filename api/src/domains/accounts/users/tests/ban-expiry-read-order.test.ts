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
import { recordStatements, transactionsIn } from '#shared/testing/statement-log.ts'

// When a patch to a user names `ban_expires` with a text, the database reads
// that text as the column's type in a statement of its own, before the
// transaction that writes the ban opens. A text it does not read answers 400
// with nothing written. A patch that names `ban_expires: null`, or does not
// name the key, sends no such read. Every test runs in one transaction that is
// rolled back, so these tests read the statements the request sent, in order,
// with the parameters each was sent with.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] })

const REASON = 'banned by the read-order test'

const startsWith = (sql: string, verb: RegExp): boolean =>
  verb.test(sql.replace(/^(\s*--[^\n]*\n)+/g, '').trimStart())
const isSelect = (sql: string) => startsWith(sql, /^SELECT\b/i)
const isWrite = (sql: string) => startsWith(sql, /^(INSERT|UPDATE|DELETE)\b/i)
const WRITES_THE_BAN = (sql: string) =>
  /UPDATE\s+auth\.users\s+SET\b[\s\S]*(\bbanned\b|"banExpires")/i.test(sql)

// A read of the text: a SELECT that was sent the text as a parameter.
const readsTheText = (text: string) => (sql: string, values: unknown[]) =>
  isSelect(sql) && values.includes(text)

// A read of some time with no table to read it from: `SELECT $1::timestamp`.
const readsATime = (sql: string) =>
  isSelect(sql) && /timestamp/i.test(sql) && !/\bFROM\b/i.test(sql)

async function theOnlyOwner(c: PoolClient) {
  const owner = await anOwner(c)
  await c.query(`UPDATE auth.users SET role = 'user' WHERE role = 'owner' AND id <> $1`, [owner.id])
  return owner
}

type Sent = { log: string[]; values: unknown[][]; status: number }

async function patchAs(caller: { id: string }, id: string, body: object): Promise<Sent> {
  const log: string[] = []
  const via: string[] = []
  const values: unknown[][] = []
  const stop = recordStatements(log, via, values)
  try {
    const status = await as(
      caller,
      async () => (await request(app).patch(`/api/users/${id}`).send(body)).status,
      'owner'
    )
    return { log, values, status }
  } finally {
    stop()
  }
}

type Named = { what: string; text: string; status: number; body: (text: string) => object }

const NAMED: Named[] = [
  {
    what: 'a ban with a future expiry on a customer',
    text: '2099-01-01 00:00:00',
    status: 200,
    body: (ban_expires) => ({ banned: true, ban_reason: REASON, ban_expires }),
  },
  {
    what: 'an expiry alone on a customer',
    text: '2099-01-01 00:00:00',
    status: 200,
    body: (ban_expires) => ({ ban_expires }),
  },
  {
    what: 'an expiry that has passed on a customer',
    text: '2001-01-01 00:00:00',
    status: 200,
    body: (ban_expires) => ({ banned: true, ban_reason: REASON, ban_expires }),
  },
  {
    what: 'an expiry the database does not read, on a customer',
    text: 'garbage',
    status: 400,
    body: (ban_expires) => ({ banned: true, ban_reason: REASON, ban_expires }),
  },
]

// The read is found by the parameter it was sent: the text.
const readOf = (sent: Sent, text: string): number =>
  sent.log.findIndex((sql, at) => readsTheText(text)(sql, sent.values[at]!))

// The transaction that holds the write of the ban.
function writingSpan(sent: Sent) {
  const write = sent.log.findIndex(WRITES_THE_BAN)
  assert.ok(write >= 0, 'no ban was written')
  const span = transactionsIn(sent.log).find(({ from, to }) => from < write && write < to)
  assert.ok(span, 'the ban was written outside a transaction')
  return span
}

for (const named of NAMED) {
  test(`${named.what}: the database reads the text before the transaction that writes opens`, async () => {
    await inWorld(async (c) => {
      const owner = await theOnlyOwner(c)
      const customer = await aUser(c)
      const sent = await patchAs(owner, customer.id, named.body(named.text))
      assert.equal(sent.status, named.status, `answered ${sent.status}`)

      const read = readOf(sent, named.text)
      assert.ok(read >= 0, 'no statement of its own read the text as a time')
      if (named.status === 400) {
        assert.equal(sent.log.some(isWrite), false, 'a statement wrote after the text was refused')
        return
      }
      assert.ok(
        read < writingSpan(sent).from,
        'the text was read after the writing transaction opened'
      )
    })
  })
}

test('the only owner banned until infinity: the text is read before the transaction that writes opens, and the answer is 409', async () => {
  await inWorld(async (c) => {
    const only = await theOnlyOwner(c)
    const sent = await patchAs(only, only.id, {
      banned: true,
      ban_reason: REASON,
      ban_expires: 'infinity',
    })
    assert.equal(sent.status, 409, `answered ${sent.status}`)
    const read = readOf(sent, 'infinity')
    assert.ok(read >= 0, 'no statement of its own read the text as a time')
    assert.ok(
      read < writingSpan(sent).from,
      'the text was read after the writing transaction opened'
    )
  })
})

const NOT_NAMED: [string, () => object][] = [
  ['ban_expires null', () => ({ banned: true, ban_reason: REASON, ban_expires: null })],
  ['an expiry null alone', () => ({ ban_expires: null })],
  ['a ban with no ban_expires key', () => ({ banned: true, ban_reason: REASON })],
  ['an unban with no ban_expires key', () => ({ banned: false })],
]

for (const [what, body] of NOT_NAMED) {
  test(`a patch with ${what} sends no read of a time`, async () => {
    await inWorld(async (c) => {
      const owner = await theOnlyOwner(c)
      const customer = await aUser(c)
      const sent = await patchAs(owner, customer.id, body())
      assert.equal(sent.status, 200, `answered ${sent.status}`)
      assert.equal(sent.log.some(readsATime), false, 'a statement of its own read a text as a time')
    })
  })
}
