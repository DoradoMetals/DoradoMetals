import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import express from 'express'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as, anonymous } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import * as auth from '#shared/middleware/authMiddleware.ts'

// Ruling 155: the ladder is user < verified_user < employee < owner.
// requireEmployee replaces requireAdmin; requireOwner guards the owner-only set.

await mockSessions()

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const guard = (name: 'requireEmployee' | 'requireOwner') => {
  const handler = (auth as Record<string, unknown>)[name]
  assert.equal(typeof handler, 'function', `authMiddleware does not export ${name}`)
  const app = express()
  app.get('/probe', handler as express.RequestHandler, (_req, res) => res.json({ ok: true }))
  return app
}

const status = (app: express.Express, role: string | null) =>
  role === null
    ? anonymous(async () => (await request(app).get('/probe')).status)
    : as({ id: TEST_ACTOR.id }, async () => (await request(app).get('/probe')).status, role)

test('requireOwner admits only an owner', async () => {
  const app = guard('requireOwner')
  assert.equal(await status(app, 'owner'), 200)
  for (const role of ['employee', 'verified_user', 'user']) {
    assert.equal(await status(app, role), 403, `${role} reached an owner-only route`)
  }
})

test('requireEmployee admits an employee and an owner, nobody below', async () => {
  const app = guard('requireEmployee')
  assert.equal(await status(app, 'employee'), 200)
  assert.equal(await status(app, 'owner'), 200)
  for (const role of ['verified_user', 'user']) {
    assert.equal(await status(app, role), 403, `${role} reached a staff route`)
  }
})

test('the retired admin role and an unknown role are admitted by neither guard', async () => {
  for (const name of ['requireEmployee', 'requireOwner'] as const) {
    const app = guard(name)
    for (const role of ['admin', 'superuser']) {
      assert.equal(await status(app, role), 403, `${role} passed ${name}`)
    }
  }
})

test('an anonymous caller is 401 at both guards', async () => {
  for (const name of ['requireEmployee', 'requireOwner'] as const) {
    assert.equal(await status(guard(name), null), 401)
  }
})

test('requireAdmin is gone from the module', () => {
  assert.equal('requireAdmin' in auth, false, 'requireAdmin still guards routes (212 of them)')
})
