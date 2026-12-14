import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import pool from '#pool'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser } from '#shared/testing/builders/index.ts'

// Ruling 155: migration 311 (written as 296 on the roles lane) turns every `admin` into `owner` and fences the
// role set. `verify:replay` is the gate member that proves it on a replay;
// this proves it on the test database.

afterAll(async () => {
  await pool.end()
})

const MIGRATIONS = path.resolve(import.meta.dirname, '../../../../../migrations')

test('migration 311 exists and is a role migration', () => {
  const files = fs.readdirSync(MIGRATIONS).filter((f) => /^311_/.test(f))
  assert.equal(files.length, 1, 'expected exactly one 311_*.sql migration')
  const sql = fs.readFileSync(path.join(MIGRATIONS, files[0]!), 'utf8')
  assert.match(sql, /owner/, 'migration 311 never names the owner role')
  assert.match(sql, /auth\.users/, 'migration 311 does not touch auth.users')
})

test('no auth.users row holds the admin role after 311', async () => {
  const { rows } = await pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM auth.users WHERE role = 'admin'`
  )
  assert.equal(rows[0]!.n, '0', 'admin rows remain after migration 311')
})

test('the role set is fenced: admin is refused, the four roles and NULL are accepted', async () => {
  await inPinnedTransaction(
    async (c) => {
      for (const role of ['user', 'verified_user', 'employee', 'owner', null]) {
        await c.query('SAVEPOINT r')
        await aUser(c, { role })
        await c.query('RELEASE SAVEPOINT r')
      }
      await c.query('SAVEPOINT bad')
      await assert.rejects(
        () => aUser(c, { role: 'admin' }),
        (err: { code?: string }) => err.code === '23514',
        'a new admin row was accepted; the CHECK on auth.users.role is missing'
      )
      await c.query('ROLLBACK TO SAVEPOINT bad')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

const migration311 = (): string => {
  const file = fs.readdirSync(MIGRATIONS).find((f) => /^311_/.test(f))!
  return fs.readFileSync(path.join(MIGRATIONS, file), 'utf8')
}

// The guard is proved on a scratch table that only this transaction sees, so
// no DDL touches auth.users: it is the same statement with the table renamed.
test('311 refuses, naming them, while role values it does not know exist; it writes nothing first', async () => {
  const sql = migration311()
  const guard = sql.slice(sql.indexOf('DO $$\nDECLARE'), sql.indexOf('UPDATE auth.users'))
  assert.match(guard, /RAISE EXCEPTION/, 'the guard block was not found ahead of the UPDATE')
  assert.ok(
    sql.indexOf('RAISE EXCEPTION') < sql.indexOf('UPDATE auth.users'),
    'the guard must run before the rename'
  )
  const probe = guard.replaceAll('auth.users', 'pg_temp.role_probe')
  await inPinnedTransaction(
    async (c) => {
      await c.query('CREATE TEMP TABLE role_probe (role text) ON COMMIT DROP')
      await c.query(
        `INSERT INTO pg_temp.role_probe (role) VALUES
           ('user'), ('verified_user'), ('admin'), ('employee'), ('owner'), (NULL),
           ('Admin'), ('superuser')`
      )
      await c.query('SAVEPOINT g')
      await assert.rejects(
        () => c.query(probe),
        (err: { message?: string }) =>
          /migration 311/.test(err.message ?? '') &&
          (err.message ?? '').includes("'Admin'") &&
          (err.message ?? '').includes("'superuser'") &&
          !(err.message ?? '').includes("'admin'"),
        'the guard let an unknown role through, or named a known one'
      )
      await c.query('ROLLBACK TO SAVEPOINT g')
      await c.query(`DELETE FROM pg_temp.role_probe WHERE role IN ('Admin', 'superuser')`)
      await c.query(probe)
    },
    { actor: TEST_ACTOR.id }
  )
})

test('311 runs again as a no-op on a database it has already fenced', async () => {
  const sql = migration311()
  await inPinnedTransaction(
    async (c) => {
      const count = async () =>
        (
          await c.query<{ n: string }>(
            `SELECT count(*)::text AS n FROM auth.users WHERE role = 'owner'`
          )
        ).rows[0]!.n
      const before = await count()
      await c.query(sql)
      assert.equal(await count(), before, 'a re-run of 311 changed the owners')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})
