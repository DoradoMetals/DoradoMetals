import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import request from 'supertest'
import pool from '#pool'
import * as fakeSms from '#providers/twilio/fake.ts'
import * as fakeEmail from '#providers/resend/fake.ts'
import { sendSignInCode } from '#documents/emails/service.ts'
import { mockSessions, restoreSessions, as, asAdmin, anonymous } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'

// A code read-back for a named number or email is the owner's: with a `number`
// or an `email` in the query, an employee answers 403 and gets no code, and an
// owner reads the code as before. With neither query, the route answers as it
// did: the code of the browser's own cookie, or null. The route exists only
// where the providers are the recording fakes.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  fakeSms.reset()
  fakeEmail.reset()
  await pool.end()
})

const NUMBER = '+15125559177'
const EMAIL = 'readback-owner-test@example.com'
const SMS_CODE = '418209'
const EMAIL_CODE = '512340'

async function recordCodes(): Promise<void> {
  await fakeSms.send(NUMBER, `${SMS_CODE} is your Dorado Metals code.`)
  await sendSignInCode({
    order_id: null,
    user_id: null,
    email: EMAIL,
    name: 'Someone',
    code: EMAIL_CODE,
    expires_in_minutes: 10,
  })
}

const readBack = (query: Record<string, string>) =>
  request(app).get('/api/account/last_code').query(query)

test('an employee reading back the code for a number answers 403 and gets no code', async () => {
  await recordCodes()
  const res = await as(TEST_ACTOR, () => readBack({ number: NUMBER }), 'employee')
  assert.equal(res.status, 403, `answered ${res.status}: ${res.text.slice(0, 120)}`)
  assert.equal(res.text.includes(SMS_CODE), false, 'the refusal carried the code')
})

test('an employee reading back the code for an email answers 403 and gets no code', async () => {
  await recordCodes()
  const res = await as(TEST_ACTOR, () => readBack({ email: EMAIL }), 'employee')
  assert.equal(res.status, 403, `answered ${res.status}: ${res.text.slice(0, 120)}`)
  assert.equal(res.text.includes(EMAIL_CODE), false, 'the refusal carried the code')
})

test('an owner reads back the code for a number and for an email', async () => {
  await recordCodes()
  const byNumber = await asAdmin(TEST_ACTOR, () => readBack({ number: NUMBER }))
  assert.equal(byNumber.status, 200, `by number answered ${byNumber.status}`)
  assert.equal(byNumber.body.code, SMS_CODE)
  const byEmail = await asAdmin(TEST_ACTOR, () => readBack({ email: EMAIL }))
  assert.equal(byEmail.status, 200, `by email answered ${byEmail.status}`)
  assert.equal(byEmail.body.code, EMAIL_CODE)
})

test('with neither a number nor an email, the route answers null to an employee, an owner and a caller with no session', async () => {
  await recordCodes()
  for (const [who, run] of [
    ['an employee', () => as(TEST_ACTOR, () => readBack({}), 'employee')],
    ['an owner', () => asAdmin(TEST_ACTOR, () => readBack({}))],
    ['a caller with no session', () => anonymous(() => readBack({}))],
  ] as const) {
    const res = await run()
    assert.equal(res.status, 200, `${who} answered ${res.status}`)
    assert.equal(res.body.code, null, `${who} was given a code`)
  }
})

test('the comment above the read-back marker names the guard the route has', () => {
  const source = readFileSync(new URL('../controller.ts', import.meta.url), 'utf8')
  assert.equal(/requireAdmin/.test(source), false, 'the controller names a guard that is gone')
  assert.match(source, /requireOwner/, 'the controller does not name the owner guard')
})
