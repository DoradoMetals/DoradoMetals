import { test } from 'vitest'
import assert from 'node:assert/strict'
import pool from '#pool'
import { readBanExpiry } from '#shared/db/read-ban-expiry.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'

// The helper asks the database to read a text as the type of the ban expiry
// column. It gives the time back as the database writes it, or null when the
// database does not read the text. A database failure that is not a data
// exception is thrown as it came.

const READ: [string, string, string][] = [
  ['a date and a time', '2099-01-01 00:00:00', '2099-01-01 00:00:00'],
  ['infinity', 'infinity', 'infinity'],
  ['minus infinity', '-infinity', '-infinity'],
  ['an offset the column drops', '2099-01-01T00:00:00+00', '2099-01-01 00:00:00'],
]

for (const [what, text, written] of READ) {
  test(`${what} is read`, async () => {
    await inPinnedTransaction(async () => {
      assert.equal(await readBanExpiry(text), written)
    })
  })
}

const NOT_READ: [string, string][] = [
  ['an empty text', ''],
  ['a word that is no time', 'garbage'],
  ['a day that does not exist', '2026-02-30'],
  ['an offset of +25:00', '2099-01-01 00:00+25:00'],
  ['a zone name the database does not know', '2099-01-01 00:00 Mars/Olympus'],
  ['a text that holds a NUL', '2099-01-01\u0000'],
]

for (const [what, text] of NOT_READ) {
  test(`${what} is not read, and the caller's transaction goes on`, async () => {
    await inPinnedTransaction(async (client) => {
      assert.equal(await readBanExpiry(text), null)
      const { rows } = await client.query<{ n: number }>('SELECT 1 AS n')
      assert.equal(rows[0]!.n, 1, 'the failed read left the transaction aborted')
    })
  })
}

async function failingWith<T>(code: string, run: () => Promise<T>): Promise<unknown> {
  const live = pool as unknown as { connect: () => Promise<unknown> }
  const { connect } = live
  const failure = Object.assign(new Error(`database error ${code}`), { code })
  live.connect = async () => {
    throw failure
  }
  try {
    await run()
  } catch (err) {
    assert.equal(err, failure, 'the failure was changed on the way')
    return err
  } finally {
    live.connect = connect
  }
  return undefined
}

test('a failure that is not a data exception is thrown as it came', async () => {
  for (const code of ['08006', '57P01', '23503', '40001']) {
    const thrown = await failingWith(code, () => readBanExpiry('2099-01-01'))
    assert.ok(thrown, `${code} was not thrown`)
  }
})

test('any SQLSTATE of class 22 is taken as not read', async () => {
  const live = pool as unknown as { connect: () => Promise<unknown> }
  const { connect } = live
  try {
    for (const code of ['22007', '22008', '22021', '22P02', '22003']) {
      live.connect = async () => {
        throw Object.assign(new Error(`database error ${code}`), { code })
      }
      assert.equal(await readBanExpiry('2099-01-01'), null, code)
    }
  } finally {
    live.connect = connect
  }
})
