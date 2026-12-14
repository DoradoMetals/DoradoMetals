import { test, afterAll, vi } from 'vitest'
import assert from 'node:assert/strict'

import type { PoolClient } from 'pg'
import query from '#shared/db/query.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser } from '#shared/testing/builders/index.ts'
import * as users from '#db/auth/users/repo.ts'
import * as throttles from '#db/auth/throttles/repo.ts'
import * as pendingSignups from '#db/auth/pending-signups/repo.ts'
import * as authSessions from '#db/auth/sessions/repo.ts'
import * as verifications from '#db/auth/verification/repo.ts'
import { Forbidden } from '#shared/errors.ts'
import * as rules from '#accounts/auth/rules.ts'
import * as service from '#accounts/auth/service.ts'
import {
  CODE,
  aSessionRow,
  mintFor,
  restoreAuthApi,
  stubAuthApi,
} from '#accounts/auth/tests/harness.ts'

const NUMBER = '+15125552001'
const WRONG = '000000'

afterAll(() => restoreAuthApi())

const verify = (code: string, session_id: string | null = null, number = NUMBER) =>
  service.verifyCode({ channel: 'sms', phone_number: number, code }, session_id)

test('a wrong code counts down, the fifth locks, and the lock outlives a right code', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      await aUser(c, { phone_number: NUMBER })
      await mintFor(c, NUMBER)

      for (let n = 1; n < rules.MAX_ATTEMPTS; n++) {
        const [view] = await verify(WRONG)
        assert.equal(view.status, 'invalid', `attempt ${n}`)
        assert.equal(view.attempts_remaining, rules.MAX_ATTEMPTS - n)
        assert.equal(view.locked_until, null)
      }

      const [locked] = await verify(WRONG)
      assert.equal(locked.status, 'locked')
      assert.equal(locked.attempts_remaining, 0)
      assert.ok(locked.locked_until, 'the Locked screen counts down from this')
      const cooldown = Date.parse(locked.locked_until as string) - Date.now()
      assert.ok(
        cooldown > (rules.LOCKOUT_SECONDS - 60) * 1000 && cooldown <= rules.LOCKOUT_SECONDS * 1000,
        `the cooldown was ${Math.round(cooldown / 1000)}s, not ${rules.LOCKOUT_SECONDS}s`
      )

      const [after, cookies] = await verify(CODE)
      assert.equal(after.status, 'locked', 'a lockout a right code clears is not a lockout')
      assert.deepEqual(cookies, [], 'and no session is minted through it')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('the right code verifies, mints a session cookie and clears the attempts', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      await aUser(c, { phone_number: NUMBER })
      await mintFor(c, NUMBER)

      const [missed] = await verify(WRONG)
      assert.equal(missed.attempts_remaining, rules.MAX_ATTEMPTS - 1)

      const [view, cookies] = await verify(CODE)
      assert.equal(view.status, 'verified')
      assert.equal(view.purpose, 'sign_in')
      assert.equal(view.attempts_remaining, rules.MAX_ATTEMPTS, 'a good code wipes the ladder')
      assert.equal(cookies.length, 1, 'the caller is signed in')
      assert.match(cookies[0]!, /session_token/)
      assert.equal(view.destination, '(•••) •••-2001', 'masked even on success')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('an expired code is not a right code', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      await aUser(c, { phone_number: NUMBER })
      await c.query(
        `INSERT INTO auth.verification (identifier, value, "expiresAt")
         VALUES ($1, $2, (now() at time zone 'UTC') - interval '1 minute')`,
        [NUMBER, `${CODE}:0`]
      )
      const [view] = await verify(CODE)
      assert.equal(view.status, 'invalid')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a code for one number does not open another', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      await aUser(c, { phone_number: NUMBER })
      await mintFor(c, NUMBER)
      const [view] = await verify(CODE, null, '+15125552099')
      assert.equal(view.status, 'invalid')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a sign-up verify creates the account and writes the real name and email', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const number = '+15125552002'
      await service.signUp(
        {
          name: 'New Person',
          email: 'new-person@dorado.test',
          phone_number: number,
          accepted_terms: true,
          captcha_token: 't',
        },
        '203.0.113.9'
      )
      assert.ok(await pendingSignups.byPhone(number), 'the answers are held until the code is')

      const [view] = await service.verifyCode(
        { channel: 'sms', phone_number: number, code: CODE },
        null
      )
      assert.equal(view.status, 'verified')
      assert.equal(view.purpose, 'sign_up')

      const made = await users.byPhone(number)
      assert.ok(made, 'the verify is what creates the user')
      assert.equal(made.email, 'new-person@dorado.test', 'the temp email is replaced at once')
      assert.equal(made.name, 'New Person')
      assert.equal(made.phone_number_verified, true)
      assert.equal(await pendingSignups.byPhone(number), undefined, 'the held answers are cleared')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('an email-only sign-up verify creates the account with no phone number', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const email = 'new-email-person@dorado.test'
      await service.signUp(
        { name: 'New Email Person', email, accepted_terms: true, captcha_token: 't' },
        '203.0.113.9'
      )
      assert.ok(await pendingSignups.byEmail(email), 'the answers are held until the code is')

      const [view] = await service.verifyCode({ channel: 'email', email, code: CODE }, null)
      assert.equal(view.status, 'verified')
      assert.equal(view.purpose, 'sign_up')

      const made = await users.byEmail(email)
      assert.ok(made, 'the verify is what creates the user')
      assert.equal(made.name, 'New Email Person')
      assert.equal(made.phone_number, null, 'a phone number is optional at sign-up')
      assert.equal(made.emailVerified, true)
      assert.equal(await pendingSignups.byEmail(email), undefined, 'the held answers are cleared')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('checking the sms consent box at sign-up stamps sms_consent_at as web_form', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const number = '+15125552010'
      await service.signUp(
        {
          name: 'Consenting Person',
          email: 'consenting-person@dorado.test',
          phone_number: number,
          accepted_terms: true,
          sms_consent: true,
          captcha_token: 't',
        },
        '203.0.113.9'
      )

      await service.verifyCode({ channel: 'sms', phone_number: number, code: CODE }, null)

      const made = await users.byPhone(number)
      assert.ok(made, 'the verify is what creates the user')
      assert.ok(made.sms_consent_at, 'the checkbox did not stamp a consent timestamp')
      assert.equal(made.sms_consent_method, 'web_form')

      const { rows: welcome } = await query<{ body: string }>(
        `SELECT body FROM crm.sms_messages WHERE direction = 'outbound' AND to_number = $1`,
        [number]
      )
      assert.equal(welcome.length, 1, 'the opt-in welcome text was not sent')
      assert.match(welcome[0].body, /Welcome to Dorado Metals/)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('an email-only sign-up with the box unchecked leaves sms_consent_at null', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const email = 'unconsenting-person@dorado.test'
      await service.signUp(
        { name: 'Unconsenting Person', email, accepted_terms: true, captcha_token: 't' },
        '203.0.113.9'
      )

      await service.verifyCode({ channel: 'email', email, code: CODE }, null)

      const made = await users.byEmail(email)
      assert.ok(made, 'the verify is what creates the user')
      assert.equal(made.sms_consent_at, null, 'sign-up proceeds without the optional checkbox')
      assert.equal(made.sms_consent_method, null)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('an email-only sign-up for an address that is already an account tells nothing and says the same thing', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const email = 'impostor-email@dorado.test'
      await aUser(c, { email })
      const { dispatched } = await import('#accounts/auth/tests/harness.ts')
      dispatched.length = 0

      const view = await service.signUp(
        { name: 'Impostor', email, accepted_terms: true, captcha_token: 't' },
        '203.0.113.9'
      )
      assert.deepEqual(dispatched, [], 'a taken email must not be told it is taken')
      assert.equal(view.status, 'sent')
      assert.equal(view.purpose, 'sign_up')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a sign-up for a number that is already an account texts nothing and says the same thing', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const number = '+15125552003'
      await aUser(c, { phone_number: number })
      const { dispatched } = await import('#accounts/auth/tests/harness.ts')
      dispatched.length = 0

      const view = await service.signUp(
        {
          name: 'Impostor',
          email: 'impostor@dorado.test',
          phone_number: number,
          accepted_terms: true,
          captcha_token: 't',
        },
        '203.0.113.9'
      )
      assert.deepEqual(dispatched, [], 'a taken number must not be told it is taken')
      assert.equal(view.status, 'sent')
      assert.equal(view.purpose, 'sign_up')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a step-up code stamps the session rather than minting a new one', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const user = await aUser(c, { phone_number: NUMBER })
      await c.query(`UPDATE auth.users SET "emailVerified" = false WHERE id = $1`, [user.id])
      const session_id = await aSessionRow(c, user.id, 3600)
      assert.equal((await authSessions.getOne(session_id))?.stepped_up_at, null)

      const identifier = rules.identifierFor(rules.STEP_UP_OTP_TYPE, NUMBER)
      await mintFor(c, identifier)

      const [view, cookies] = await verify(CODE, session_id)
      assert.equal(view.purpose, 'step_up')
      assert.equal(view.status, 'verified')
      assert.deepEqual(cookies, [], 'a step-up proves the session it already has')

      const after = await authSessions.getOne(session_id)
      assert.ok(after?.stepped_up_at, 'the session was not stamped')
      assert.equal(rules.isFresh(after, Date.now()), true, 'and is fresh again')
      assert.equal(
        await verifications.byIdentifier(identifier),
        undefined,
        'a step-up code is single use'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a step-up with no identifier proves the code against the session owner', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const built = await aUser(c, { phone_number: NUMBER })
      const user = await users.getOne(built.id)
      rules.assertUser(user)
      const session_id = await aSessionRow(c, user.id, 3600)
      const channel = rules.stepUpChannel(user)
      const identifier = rules.identifierFor(rules.STEP_UP_OTP_TYPE, rules.stepUpDestination(user))
      await mintFor(c, identifier)

      const [view, cookies] = await service.verifyCode({ channel, code: CODE }, session_id)
      assert.equal(view.purpose, 'step_up')
      assert.equal(view.status, 'verified')
      assert.deepEqual(cookies, [])
      assert.notEqual(
        view.destination,
        rules.stepUpDestination(user),
        'the destination stays masked'
      )
      assert.ok(
        (await authSessions.getOne(session_id))?.stepped_up_at,
        'the session was not stamped'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a verify with no identifier and no session is refused', async () => {
  await assert.rejects(
    service.verifyCode({ channel: 'email', code: CODE }, null),
    /email address is required/
  )
})

const stepUpCodeFor = (destination: string): string =>
  rules.identifierFor(rules.STEP_UP_OTP_TYPE, destination)

const storedSession = (session_id: string) => authSessions.getOne(session_id)

test('a session given the destination of another account and its step-up code is not stepped up', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const owner = await aUser(c, { phone_number: '+15125550151' })
      const other = await aUser(c, { phone_number: '+15125550152' })
      const session_id = await aSessionRow(c, owner.id, 3600)
      await mintFor(c, stepUpCodeFor(other.email))

      const [view, cookies] = await service.verifyCode(
        { channel: 'email', email: other.email, code: CODE },
        session_id
      )

      assert.equal((await storedSession(session_id))?.stepped_up_at, null)
      assert.notEqual(view.purpose, 'step_up')
      assert.equal(view.purpose, 'sign_in')
      assert.equal(view.status, 'invalid')
      assert.deepEqual(cookies, [])
      assert.ok(
        await verifications.byIdentifier(stepUpCodeFor(other.email)),
        'the step-up code of the other account is not spent'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('the same holds when the other account steps up by phone', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const owner = await aUser(c, { phone_number: '+15125550153' })
      const other = await aUser(c, { phone_number: '+15125550154' })
      await c.query(`UPDATE auth.users SET "emailVerified" = false WHERE id = $1`, [other.id])
      const session_id = await aSessionRow(c, owner.id, 3600)
      await mintFor(c, stepUpCodeFor('+15125550154'))

      const [view] = await verify(CODE, session_id, '+15125550154')

      assert.equal((await storedSession(session_id))?.stepped_up_at, null)
      assert.notEqual(view.purpose, 'step_up')
      assert.equal(view.status, 'invalid')
      assert.ok(await verifications.byIdentifier(stepUpCodeFor('+15125550154')))
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a session given the destination of another account and a right sign-in code for it signs in there and is not stepped up', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const owner = await aUser(c, { phone_number: '+15125550155' })
      const other = await aUser(c, { phone_number: '+15125550156' })
      await c.query(`UPDATE auth.users SET "emailVerified" = false WHERE id = $1`, [other.id])
      const session_id = await aSessionRow(c, owner.id, 3600)
      const signInCode = '735192'
      await mintFor(c, stepUpCodeFor('+15125550156'))
      await mintFor(c, '+15125550156', signInCode)

      const [view, cookies] = await verify(signInCode, session_id, '+15125550156')

      assert.equal(view.status, 'verified')
      assert.equal(view.purpose, 'sign_in')
      assert.equal(cookies.length, 1, 'a sign-in mints a session')
      const after = await storedSession(session_id)
      assert.equal(after?.stepped_up_at, null, 'the session of the caller is as it was')
      assert.equal(after?.factor_changed, null)
      assert.equal(await verifications.byIdentifier('+15125550156'), undefined)
      assert.ok(
        await verifications.byIdentifier(stepUpCodeFor('+15125550156')),
        'the step-up code of the other account is not spent'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a session given its own destination in upper case steps up', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const owner = await aUser(c, { phone_number: '+15125550157' })
      const session_id = await aSessionRow(c, owner.id, 3600)
      await mintFor(c, stepUpCodeFor(owner.email))

      const [view, cookies] = await service.verifyCode(
        { channel: 'email', email: owner.email.toUpperCase(), code: CODE },
        session_id
      )

      assert.equal(view.purpose, 'step_up')
      assert.equal(view.status, 'verified')
      assert.deepEqual(cookies, [])
      assert.ok((await storedSession(session_id))?.stepped_up_at, 'the session was not stamped')
      assert.equal(await verifications.byIdentifier(stepUpCodeFor(owner.email)), undefined)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a session given no destination steps up on its own destination and spends no other code', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const owner = await aUser(c, { phone_number: '+15125550158' })
      const other = await aUser(c, { phone_number: '+15125550159' })
      const session_id = await aSessionRow(c, owner.id, 3600)
      const other_session_id = await aSessionRow(c, other.id, 3600)
      await mintFor(c, stepUpCodeFor(owner.email))
      await mintFor(c, stepUpCodeFor(other.email), '735192')

      const [view] = await service.verifyCode({ channel: 'email', code: CODE }, session_id)

      assert.equal(view.purpose, 'step_up')
      assert.equal(view.status, 'verified')
      assert.ok((await storedSession(session_id))?.stepped_up_at)
      assert.equal(await verifications.byIdentifier(stepUpCodeFor(owner.email)), undefined)
      assert.ok(await verifications.byIdentifier(stepUpCodeFor(other.email)))
      assert.equal((await storedSession(other_session_id))?.stepped_up_at, null)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a step-up is checked on the phone of the session user whatever channel the call names', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const phone = '+15125550201'
      const owner = await aUser(c, { phone_number: phone })
      await c.query(`UPDATE auth.users SET "emailVerified" = false WHERE id = $1`, [owner.id])
      const session_id = await aSessionRow(c, owner.id, 3600)
      await mintFor(c, stepUpCodeFor(phone))
      const emailSubject = rules.subjectOf('email', phone)

      for (let n = 1; n <= rules.MAX_ATTEMPTS; n++) await verify(WRONG, session_id, phone)
      const locked = await throttles.getOne(rules.subjectOf('phone', phone))
      assert.equal(locked?.attempts, rules.MAX_ATTEMPTS)
      assert.ok(locked?.locked_until, 'five misses through sms lock the phone')

      const [sixth] = await verify(WRONG, session_id, phone)
      const [viaEmail] = await service.verifyCode(
        { channel: 'email', email: phone, code: WRONG },
        session_id
      )
      assert.equal(viaEmail.status, 'locked')
      assert.equal(viaEmail.attempts_remaining, sixth.attempts_remaining)
      assert.equal(viaEmail.locked_until, sixth.locked_until)
      assert.equal(await throttles.getOne(emailSubject), undefined)

      const [right] = await service.verifyCode(
        { channel: 'email', email: phone, code: CODE },
        session_id
      )
      assert.notEqual(right.status, 'verified')
      assert.equal((await storedSession(session_id))?.stepped_up_at, null)
      assert.equal(await throttles.getOne(emailSubject), undefined)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a session given its own destination with no step-up code outstanding signs in with a right sign-in code', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const owner = await aUser(c, { phone_number: '+15125550202' })
      const session_id = await aSessionRow(c, owner.id, 3600)
      await mintFor(c, rules.identifierFor(rules.SIGN_IN_OTP_TYPE, owner.email))
      assert.equal(await verifications.byIdentifier(stepUpCodeFor(owner.email)), undefined)

      const [view, cookies] = await service.verifyCode(
        { channel: 'email', email: owner.email, code: CODE },
        session_id
      )

      assert.equal(view.status, 'verified')
      assert.equal(view.purpose, 'sign_in')
      assert.equal(cookies.length, 1)
      assert.equal((await storedSession(session_id))?.stepped_up_at, null)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a session id whose row was deleted, given a destination and a right sign-in code, signs in', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const owner = await aUser(c, { phone_number: '+15125550203' })
      const gone = await aSessionRow(c, owner.id, 3600)
      await c.query(`DELETE FROM auth.sessions WHERE id = $1`, [gone])
      assert.equal(await storedSession(gone), undefined)
      await mintFor(c, rules.identifierFor(rules.SIGN_IN_OTP_TYPE, owner.email))

      const [view, cookies] = await service.verifyCode(
        { channel: 'email', email: owner.email, code: CODE },
        gone
      )

      assert.equal(view.status, 'verified')
      assert.equal(view.purpose, 'sign_in')
      assert.equal(cookies.length, 1)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a user whose stored email has upper-case letters steps up when the session gives it in lower case', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const owner = await aUser(c, { phone_number: '+15125550204' })
      const stored = `Mixed.${owner.email.toUpperCase()}`
      await c.query(`UPDATE auth.users SET email = $2 WHERE id = $1`, [owner.id, stored])
      const session_id = await aSessionRow(c, owner.id, 3600)
      await mintFor(c, stepUpCodeFor(stored))

      const [view, cookies] = await service.verifyCode(
        { channel: 'email', email: stored.toLowerCase(), code: CODE },
        session_id
      )

      assert.equal(view.purpose, 'step_up')
      assert.equal(view.status, 'verified')
      assert.deepEqual(cookies, [])
      assert.ok((await storedSession(session_id))?.stepped_up_at, 'the session was not stamped')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a session id whose row was deleted, given no destination, is refused with the session error', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const owner = await aUser(c, { phone_number: '+15125550205' })
      const gone = await aSessionRow(c, owner.id, 3600)
      await c.query(`DELETE FROM auth.sessions WHERE id = $1`, [gone])
      let raised: unknown
      assert.throws(
        () => rules.assertSession(undefined),
        (err: unknown) => {
          raised = err
          return true
        }
      )
      assert.ok(raised instanceof Forbidden)

      await assert.rejects(
        () => service.verifyCode({ channel: 'email', code: CODE }, gone),
        (err: unknown) => {
          assert.ok(err instanceof Forbidden)
          assert.equal((err as Forbidden).message, (raised as Forbidden).message)
          return true
        }
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

// The date is held fixed so that two views compare in every field.
async function withDateHeld<T>(fn: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] })
  try {
    return await fn()
  } finally {
    vi.useRealTimers()
  }
}

const IP = '203.0.113.9'

const heldSignUp = (c: PoolClient, phone_number: string | null, email: string) =>
  pendingSignups.create(
    { phone_number, email, name: 'Held Person', expires_at: rules.otpExpiresAt(Date.now()) },
    c
  )

const signUpBy = (name: string, email: string, phone_number?: string) =>
  service.signUp({ name, email, phone_number, accepted_terms: true, captcha_token: 't' }, IP)

test('a wrong code for a known number and for an unknown one, each with a held sign-up, is answered alike', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      await withDateHeld(async () => {
        const known = '+15125550161'
        const unknown = '+17375550161'
        await aUser(c, { phone_number: known })
        await signUpBy('Held Person', 'held-known@dorado.test', known)
        await signUpBy('Held Person', 'held-unknown@dorado.test', unknown)
        assert.ok(await pendingSignups.byPhone(known), 'a sign-up is held for the known number')
        assert.ok(await pendingSignups.byPhone(unknown), 'and for the unknown one')
        assert.equal(
          await verifications.byIdentifier(known),
          undefined,
          'a taken number is sent no code'
        )
        assert.ok(await verifications.byIdentifier(unknown), 'a free number is sent one')

        const [first] = await verify(WRONG, null, known)
        const [second] = await verify(WRONG, null, unknown)

        assert.equal(first.purpose, 'sign_up')
        assert.equal(first.status, 'invalid')
        assert.deepEqual(first, second)
      })
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a wrong code for a known address and for an unknown one, each with a held sign-up, is answered alike', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      await withDateHeld(async () => {
        const known = 'held-known@dorado.test'
        const unknown = 'held-unknown@dorado.test'
        const signIn = (email: string) => rules.identifierFor(rules.SIGN_IN_OTP_TYPE, email)
        await aUser(c, { email: known })
        await signUpBy('Held Person', known)
        await signUpBy('Held Person', unknown)
        assert.ok(await pendingSignups.byEmail(known), 'a sign-up is held for the known address')
        assert.ok(await pendingSignups.byEmail(unknown), 'and for the unknown one')
        assert.equal(await verifications.byIdentifier(signIn(known)), undefined)
        assert.ok(await verifications.byIdentifier(signIn(unknown)))

        const [first] = await service.verifyCode(
          { channel: 'email', email: known, code: WRONG },
          null
        )
        const [second] = await service.verifyCode(
          { channel: 'email', email: unknown, code: WRONG },
          null
        )

        assert.equal(first.purpose, 'sign_up')
        assert.equal(first.status, 'invalid')
        assert.deepEqual(first, second)
      })
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a wrong code for a known number and for an unknown one, neither with a held sign-up, is answered alike', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      await withDateHeld(async () => {
        const known = '+15125550162'
        const unknown = '+17375550162'
        await aUser(c, { phone_number: known })
        await mintFor(c, known)
        await mintFor(c, unknown)

        const [first] = await verify(WRONG, null, known)
        const [second] = await verify(WRONG, null, unknown)

        assert.equal(first.purpose, 'sign_in')
        assert.deepEqual(first, second)
      })
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a wrong step-up code is answered as a step-up', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const owner = await aUser(c, { phone_number: '+15125550163' })
      const session_id = await aSessionRow(c, owner.id, 3600)
      await mintFor(c, stepUpCodeFor(owner.email))

      const [view] = await service.verifyCode(
        { channel: 'email', email: owner.email, code: WRONG },
        session_id
      )

      assert.equal(view.purpose, 'step_up')
      assert.equal(view.status, 'invalid')
      assert.equal(view.attempts_remaining, rules.MAX_ATTEMPTS - 1)
      assert.equal((await storedSession(session_id))?.stepped_up_at, null)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a right code for a known number with a held sign-up verifies as a sign-in', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const known = '+15125550164'
      await aUser(c, { phone_number: known })
      await heldSignUp(c, known, 'held-verified@dorado.test')
      await mintFor(c, known)

      const [view, cookies] = await verify(CODE, null, known)

      assert.equal(view.status, 'verified')
      assert.equal(view.purpose, 'sign_in')
      assert.equal(cookies.length, 1)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

const LAPSED = `UPDATE auth.otp_throttles SET locked_until = now() - interval '1 minute' WHERE subject = $1`

async function lockedNumber(c: PoolClient, number: string): Promise<string> {
  await aUser(c, { phone_number: number })
  await mintFor(c, number)
  for (let n = 1; n <= rules.MAX_ATTEMPTS; n++) await verify(WRONG, null, number)
  const subject = rules.subjectOf('phone', number)
  const locked = await throttles.getOne(subject)
  assert.equal(locked?.attempts, rules.MAX_ATTEMPTS)
  assert.ok(locked?.locked_until, 'the fifth miss locked the number')
  return subject
}

test('after a lock has run out the next miss is the first miss', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const number = '+15125550165'
      const subject = await lockedNumber(c, number)
      await c.query(LAPSED, [subject])

      const [view] = await verify(WRONG, null, number)

      assert.equal(view.status, 'invalid')
      assert.equal(view.locked_until, null)
      assert.equal(view.attempts_remaining, rules.MAX_ATTEMPTS - 1)
      assert.equal((await throttles.getOne(subject))?.attempts, 1)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('five more misses after a lock has run out lock the number again', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const number = '+15125550166'
      const subject = await lockedNumber(c, number)
      await c.query(LAPSED, [subject])

      for (let n = 1; n < rules.MAX_ATTEMPTS; n++) {
        const [view] = await verify(WRONG, null, number)
        assert.equal(view.status, 'invalid', `miss ${n}`)
        assert.equal(view.attempts_remaining, rules.MAX_ATTEMPTS - n)
      }
      const [locked] = await verify(WRONG, null, number)
      assert.equal(locked.status, 'locked')
      assert.ok(locked.locked_until)
      const cooldown = Date.parse(locked.locked_until as string) - Date.now()
      assert.ok(cooldown > (rules.LOCKOUT_SECONDS - 60) * 1000, 'a new cooldown starts')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('a right code verifies after a lock has run out and clears the ladder', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const number = '+15125550167'
      const subject = await lockedNumber(c, number)
      await c.query(LAPSED, [subject])

      const [view, cookies] = await verify(CODE, null, number)

      assert.equal(view.status, 'verified')
      assert.equal(view.attempts_remaining, rules.MAX_ATTEMPTS)
      assert.equal(cookies.length, 1)
      assert.equal((await throttles.getOne(subject))?.attempts, 0)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('five misses for a number with no code minted lock it as five misses with a code do, and the views are equal after each miss', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      await withDateHeld(async () => {
        const withCode = '+15125550173'
        const noCode = '+17375550173'
        await aUser(c, { phone_number: withCode })
        await aUser(c, { phone_number: noCode })
        await mintFor(c, withCode)
        assert.equal(await verifications.byIdentifier(noCode), undefined)

        for (let n = 1; n <= rules.MAX_ATTEMPTS; n++) {
          const [expected] = await verify(WRONG, null, withCode)
          const [view] = await verify(WRONG, null, noCode)
          assert.equal(expected.status, n < rules.MAX_ATTEMPTS ? 'invalid' : 'locked', `miss ${n}`)
          assert.equal(expected.attempts_remaining, rules.MAX_ATTEMPTS - n)
          assert.deepEqual(view, expected, `after miss ${n}`)
        }

        const subject = rules.subjectOf('phone', noCode)
        assert.equal((await throttles.getOne(subject))?.attempts, rules.MAX_ATTEMPTS)
        await mintFor(c, noCode)
        const [after, cookies] = await verify(CODE, null, noCode)
        assert.equal(after.status, 'locked', 'a lock outlives a right code')
        assert.deepEqual(cookies, [])
      })
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('five misses against a code that has expired lock the number', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      stubAuthApi(c)
      const number = '+15125550171'
      await aUser(c, { phone_number: number })
      await c.query(
        `INSERT INTO auth.verification (identifier, value, "expiresAt")
         VALUES ($1, $2, (now() at time zone 'UTC') - interval '1 minute')`,
        [number, `${CODE}:0`]
      )

      for (let n = 1; n < rules.MAX_ATTEMPTS; n++) {
        const [view] = await verify(WRONG, null, number)
        assert.equal(view.status, 'invalid', `miss ${n}`)
      }
      const [locked] = await verify(WRONG, null, number)

      assert.equal(locked.status, 'locked')
      assert.ok(locked.locked_until)
      assert.equal((await throttles.getOne(rules.subjectOf('phone', number)))?.attempts, 5)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})
