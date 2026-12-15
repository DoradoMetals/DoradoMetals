import { test, afterAll, afterEach } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { sign } from '#providers/twilio/signature.ts'
import { mockSessions, restoreSessions } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aUser } from '#shared/testing/builders/index.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const TOKEN = 'test-twilio-auth-token'
const PUBLIC_URL = 'https://api.example.test'

const saved = new Map<string, string | undefined>()
function setEnv(name: string, value: string): void {
  if (!saved.has(name)) saved.set(name, process.env[name])
  process.env[name] = value
}
afterEach(() => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  saved.clear()
})

let counter = 0
const aSid = () => `CAstart${String((counter += 1)).padStart(24, '0')}`

const post = (form: Record<string, string>) => {
  setEnv('TWILIO_AUTH_TOKEN', TOKEN)
  setEnv('PUBLIC_API_URL', PUBLIC_URL)
  return request(app)
    .post('/api/calls/twiml')
    .type('form')
    .set('X-Twilio-Signature', sign(`${PUBLIC_URL}/api/calls/twiml`, form, TOKEN))
    .send(form)
}

async function anEmployeeRow(c: PoolClient): Promise<string> {
  const user = await aUser(c)
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO auth.employees (user_id, role, enabled) VALUES ($1, 'agent', true) RETURNING id`,
    [user.id]
  )
  return rows[0]!.id
}

const callsWith = async (c: PoolClient, sid: string) =>
  (
    await c.query<{ direction: string; employee_id: string | null }>(
      `SELECT direction, employee_id FROM crm.calls WHERE provider_sid = $1`,
      [sid]
    )
  ).rows

test('a call started by a client whose identity is not a uuid answers 400 and writes no call', async () => {
  await inPinnedTransaction(
    async (c) => {
      for (const identity of ['not-a-uuid', '', '12345', 'abcdef01234567890abcdef012345678']) {
        const CallSid = aSid()

        const res = await post({ CallSid, From: `client:${identity}`, To: '+15125550174' })

        assert.equal(res.status, 400, `${JSON.stringify(identity)} answered ${res.status}`)
        assert.deepEqual(await callsWith(c, CallSid), [], 'a call row was written')
      }
    },
    { actor: TEST_ACTOR.id }
  )
})

test('a call started by a client whose identity is an employee id dials the number and records the call', async () => {
  await inPinnedTransaction(
    async (c) => {
      const employee_id = await anEmployeeRow(c)
      const CallSid = aSid()

      const res = await post({ CallSid, From: `client:${employee_id}`, To: '+15125550175' })

      assert.equal(res.status, 200, res.text)
      assert.ok(res.text.includes('<Number>+15125550175</Number>'), res.text)
      assert.deepEqual(await callsWith(c, CallSid), [{ direction: 'outbound', employee_id }])
    },
    { actor: TEST_ACTOR.id }
  )
})

test('a client identity in upper case is recorded as the employee id', async () => {
  await inPinnedTransaction(
    async (c) => {
      const employee_id = await anEmployeeRow(c)
      const upper = employee_id.toUpperCase()
      assert.notEqual(upper, employee_id, 'the fixture id has no letter to change')
      const CallSid = aSid()

      const res = await post({ CallSid, From: `client:${upper}`, To: '+15125550176' })

      assert.equal(res.status, 200, res.text)
      assert.deepEqual(await callsWith(c, CallSid), [{ direction: 'outbound', employee_id }])
    },
    { actor: TEST_ACTOR.id }
  )
})

test('a call from a number is not read as a client and needs no id', async () => {
  await inPinnedTransaction(
    async (c) => {
      const CallSid = aSid()

      const res = await post({ CallSid, From: '+15125550177', To: '+15125550000' })

      assert.equal(res.status, 200, res.text)
      assert.deepEqual(await callsWith(c, CallSid), [{ direction: 'inbound', employee_id: null }])
    },
    { actor: TEST_ACTOR.id }
  )
})
