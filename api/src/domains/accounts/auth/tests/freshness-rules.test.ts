import { test } from 'vitest'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sessionVerdict, sessionRole } from '#accounts/auth/rules.ts'

// The freshness read hands the session verdict one flag, `ban_in_force`: the
// database says whether the user's ban is in force now (banned, and either no
// expiry or an expiry that has not passed). The verdict reads the flag and
// takes no clock. What the database decides, from the stored expiry, is
// covered by the tests that go through the real session read.

// The row has the flag, and the verdict takes the row alone. The types of the
// function are written for the row of the flag, so the test calls it through
// a plain signature.
const verdictOf = sessionVerdict as unknown as (row: unknown) => string
const roleOf = sessionRole as unknown as (row: unknown) => string | null
const row = (ban_in_force: boolean, role: string | null = 'user') => ({ ban_in_force, role })

test('a session with no row is revoked - the cookie outlives the row it names', () => {
  assert.equal(
    verdictOf(undefined),
    'revoked',
    'the freshness read is what sees a revoked session; the signed cookie ' +
      'still parses for up to five minutes after the row is deleted'
  )
})

test('a user whose ban is not in force is live', () => {
  assert.equal(verdictOf(row(false)), 'live')
})

test('a user whose ban is in force is banned, whatever the ban was written with', () => {
  assert.equal(verdictOf(row(true)), 'banned')
  assert.equal(verdictOf(row(true, 'employee')), 'banned')
  assert.equal(verdictOf(row(true, 'owner')), 'banned')
})

test('the verdict takes no clock', () => {
  assert.equal(
    sessionVerdict.length,
    1,
    'the verdict takes more than the row: a ban is judged in the database, against its own clock'
  )
})

test('the role is the database row, and absent means no role at all', () => {
  assert.equal(roleOf(row(false, 'owner')), 'owner')
  assert.equal(roleOf(row(false, null)), null)
  assert.equal(
    roleOf(undefined),
    null,
    "no row is no role - a revoked session must not keep the cookie's admin"
  )
})

// No file of the application, outside a test, holds the expiry of a ban beside
// a clock. Comments are not read; a line is judged with the six lines on each
// side of it.
const SRC = fileURLToPath(new URL('../../../../', import.meta.url))
const WINDOW = 6

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return name === 'node_modules' || name === 'tests' || name === 'testing'
        ? []
        : sourceFiles(path)
    }
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : []
  })
}

const withoutComments = (text: string): string =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '')

test('no file of the application compares the expiry of a ban with a clock', () => {
  const files = sourceFiles(SRC)
  assert.ok(files.length > 200, `the scan saw only ${files.length} files`)
  const found: string[] = []
  for (const file of files) {
    const lines = withoutComments(readFileSync(file, 'utf8')).split('\n')
    lines.forEach((line, at) => {
      if (!/\b(ban_expires|banExpires)\b/.test(line)) return
      const near = lines.slice(Math.max(0, at - WINDOW), at + WINDOW + 1).join('\n')
      if (/\bDate\b|\bgetTime\b|\bnow\b/.test(near)) {
        found.push(`${file.slice(SRC.length).split(sep).join('/')}:${at + 1}`)
      }
    })
  }
  assert.deepEqual(found, [])
})
