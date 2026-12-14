import { test, describe, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import assert from 'node:assert/strict'
import { Writable } from 'node:stream'
import request from 'supertest'
import pino from 'pino'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { askForCode } from '#shared/testing/readback-cookie.ts'

// Off loopback, a browser reads a code back only after it has shown the
// read-back key. The gate reads the configuration, so each case builds the app
// from a fresh module registry with its own environment.
//
// The cookie that names the destination is the server's own: it is earned once
// by asking for a code, on a rig that reads codes back, and sent to every rig.

const KEY = 'readback-fixture-key-0123456789-abcdefgh'
const OTHER_KEY = 'another-readback-key-0123456789-abcdefgh'
const WRONG_SAME_LENGTH = `${KEY.slice(0, -1)}j`
const ORIGIN = 'https://uat.example.test'
const LOOPBACK = 'http://localhost:3000'
const COOKIE = 'dorado.readback'
const PHONE = '+15125559100'
const OTHER_PHONE = '+15125559142'
const CODE = '418209'
const BOOT_MS = 120_000
const PENDING_COOKIE = 'dorado.last_code_to'

// Cookie values that are not a valid percent-escape: a short sequence, a bare
// percent, a non-hex pair, an overlong form and a lone surrogate. Each makes
// decodeURIComponent throw.
const BROKEN_ESCAPES = ['%E0%A4%A', '%', '%zz', '%C0%AF', '%ED%A0%80']

assert.equal(KEY.length, 40)
assert.equal(OTHER_KEY.length, 40)
assert.notEqual(WRONG_SAME_LENGTH, KEY)

type Config = {
  READBACK_KEY?: string
  FRONTEND_URL?: string
  NODE_ENV?: string
}

const pools: { end: () => Promise<void> }[] = []

async function boot(config: Config) {
  vi.resetModules()
  // An empty value is "not set": dotenv leaves a name that is already defined.
  vi.stubEnv('READBACK_KEY', config.READBACK_KEY ?? '')
  vi.stubEnv('FRONTEND_URL', config.FRONTEND_URL ?? LOOPBACK)
  vi.stubEnv('NODE_ENV', config.NODE_ENV ?? 'test')
  vi.stubEnv('SMS_PROVIDER', 'fake')
  vi.stubEnv('LOG_LEVEL', 'silent')

  const session = await import('#shared/testing/session.ts')
  await session.mockSessions()
  const { default: app } = await import('#app')
  const sms = await import('#providers/twilio/fake.ts')
  const mail = await import('#providers/resend/fake.ts')
  const { default: pool } = await import('#pool')
  const pinned = await import('#shared/testing/pinned-pool.ts')
  pools.push(pool)
  sms.reset()
  mail.reset()
  return { app, session, sms, mail, pinned }
}

type Rig = Awaited<ReturnType<typeof boot>>

afterAll(async () => {
  vi.unstubAllEnvs()
  vi.resetModules()
  await Promise.all(pools.map((pool) => pool.end()))
})

// The cookie the server sets for a code asked for at each number. The route
// sets it only where codes are read back, so a rig on loopback with no key asks
// for it. Its value does not depend on READBACK_KEY or on the gate, so the
// other rigs, closed ones too, are sent the same cookie. The send writes a
// throttle row, so it runs in a transaction that is rolled back.
const earned = new Map<string, string>()

beforeAll(async () => {
  const rig = await boot({ FRONTEND_URL: LOOPBACK })
  await rig.pinned.inPinnedTransaction(
    async () => {
      for (const number of [PHONE, OTHER_PHONE]) {
        earned.set(number, await askForCode(rig.app, { channel: 'sms', destination: number }))
      }
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
}, BOOT_MS)

const forget = (rig: Rig): void => {
  rig.sms.reset()
  rig.mail.reset()
}

type Who = 'anonymous' | 'user' | 'admin'

type Options = { who?: Who; cookies?: string[] }

function get(rig: Rig, url: string, options: Options = {}) {
  const run = () => {
    const req = request(rig.app).get(url)
    return options.cookies?.length ? req.set('Cookie', options.cookies.join('; ')) : req
  }
  switch (options.who ?? 'anonymous') {
    case 'admin':
      return rig.session.asAdmin(TEST_ACTOR, run)
    case 'user':
      return rig.session.asUser(TEST_ACTOR, run)
    default:
      return rig.session.anonymous(run)
  }
}

const pendingFor = (number: string): string => {
  const cookie = earned.get(number)
  assert.ok(cookie, `no cookie was earned for ${number}`)
  return cookie
}

const setCookies = (res: { headers: Record<string, unknown> }): string[] => {
  const raw = res.headers['set-cookie']
  return Array.isArray(raw) ? raw.map(String) : raw ? [String(raw)] : []
}

const readbackLine = (res: { headers: Record<string, unknown> }): string | undefined =>
  setCookies(res).find((line) => line.startsWith(`${COOKIE}=`))

// The marker a browser earns: it shows the key once and keeps the cookie.
async function marker(rig: Rig, key = KEY, extra: Record<string, string> = {}): Promise<string> {
  const req = request(rig.app).get('/api/account/readback_key').query({ key })
  const res = await Object.entries(extra).reduce((r, [name, value]) => r.set(name, value), req)
  assert.equal(res.status, 303, `readback_key with the right key answered ${res.status}`)
  const line = readbackLine(res)
  assert.ok(line, `readback_key set no ${COOKIE} cookie`)
  return line.split(';')[0]!
}

const valueOf = (cookie: string): string => cookie.slice(cookie.indexOf('=') + 1)

async function sendCode(rig: Rig, to = PHONE): Promise<void> {
  await rig.sms.send(to, `${CODE} is your Dorado Metals code.`)
}

const noStore = /\bno-store\b/

function assertQuiet404(res: { status: number; headers: Record<string, unknown> }, what: string) {
  assert.equal(res.status, 404, `${what}: answered ${res.status}`)
  assert.deepEqual(setCookies(res), [], `${what}: a cookie was set`)
  assert.match(String(res.headers['cache-control'] ?? ''), noStore, `${what}: Cache-Control`)
  assert.equal(res.headers['referrer-policy'], 'no-referrer', `${what}: Referrer-Policy`)
}

// ---------------------------------------------------------------------------
// The gate is on: READBACK_KEY is set, and the process is not production.
// ---------------------------------------------------------------------------

describe('the gate is on: READBACK_KEY is set off production', () => {
  let rig: Rig
  beforeAll(async () => {
    rig = await boot({ READBACK_KEY: KEY, FRONTEND_URL: ORIGIN })
  }, BOOT_MS)
  beforeEach(() => forget(rig))

  test('last_code answers 404 to a browser that holds no marker', async () => {
    await sendCode(rig)
    const res = await get(rig, '/api/account/last_code', { cookies: [pendingFor(PHONE)] })
    assert.equal(res.status, 404)
    assert.equal(res.text.includes(CODE), false, 'the code was in the answer')
  })

  test('last_code answers the code to a browser that holds the marker', async () => {
    await sendCode(rig)
    const held = await marker(rig)
    const res = await get(rig, '/api/account/last_code', { cookies: [pendingFor(PHONE), held] })
    assert.equal(res.status, 200)
    assert.equal(res.body.code, CODE)
  })

  test('with the marker, last_code reads only the destination the browser asked a code for', async () => {
    await sendCode(rig, OTHER_PHONE)
    const held = await marker(rig)
    const res = await get(rig, '/api/account/last_code', { cookies: [pendingFor(PHONE), held] })
    assert.equal(res.status, 200)
    assert.equal(res.body.code, null)
    const none = await get(rig, '/api/account/last_code', { cookies: [held] })
    assert.equal(none.status, 200)
    assert.equal(none.body.code, null)
  })

  test('the admin query form of last_code answers 404 to an admin without the marker', async () => {
    await sendCode(rig)
    const res = await get(rig, `/api/account/last_code?number=${encodeURIComponent(PHONE)}`, {
      who: 'admin',
    })
    assert.equal(res.status, 404)
    assert.equal(res.text.includes(CODE), false, 'the code was in the answer')
  })

  test('the admin query form of last_code answers an admin who holds the marker', async () => {
    await sendCode(rig)
    const held = await marker(rig)
    const res = await get(rig, `/api/account/last_code?number=${encodeURIComponent(PHONE)}`, {
      who: 'admin',
      cookies: [held],
    })
    assert.equal(res.status, 200)
    assert.equal(res.body.code, CODE)
  })

  test('the admin query form still refuses a non-admin who holds the marker', async () => {
    await sendCode(rig)
    const held = await marker(rig)
    const url = `/api/account/last_code?number=${encodeURIComponent(PHONE)}`
    const user = await get(rig, url, { who: 'user', cookies: [held] })
    assert.equal(user.status, 403)
    const anonymous = await get(rig, url, { cookies: [held] })
    assert.equal(anonymous.status, 401)
  })

  test('the admin query form answers 404 to a non-admin and to an anonymous caller without the marker', async () => {
    const url = `/api/account/last_code?number=${encodeURIComponent(PHONE)}`
    assert.equal((await get(rig, url, { who: 'user' })).status, 404)
    assert.equal((await get(rig, url)).status, 404)
  })

  test('messages answers 404 to a browser that holds no marker', async () => {
    await sendCode(rig)
    const res = await get(rig, '/api/account/messages', { cookies: [pendingFor(PHONE)] })
    assert.equal(res.status, 404)
    assert.equal(res.text.includes(CODE), false, 'a message was in the answer')
  })

  test('messages lists the pending destination to a browser that holds the marker', async () => {
    await sendCode(rig)
    const held = await marker(rig)
    const res = await get(rig, '/api/account/messages', { cookies: [pendingFor(PHONE), held] })
    assert.equal(res.status, 200)
    assert.equal(res.body.length, 1)
    assert.equal(res.body[0].channel, 'sms')
    assert.equal(res.body[0].to, PHONE)
  })

  test('with the marker, messages lists nothing for a destination nothing was sent to', async () => {
    await sendCode(rig)
    const held = await marker(rig)
    const res = await get(rig, '/api/account/messages', {
      cookies: [pendingFor(OTHER_PHONE), held],
    })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body, [])
  })

  test('a single message answers 404 to a browser that holds no marker', async () => {
    const sent = await rig.sms.send(PHONE, `${CODE} is your Dorado Metals code.`)
    const res = await get(rig, `/api/account/messages/${sent.provider_sid}`, {
      cookies: [pendingFor(PHONE)],
    })
    assert.equal(res.status, 404)
    assert.equal(res.text.includes(CODE), false, 'the message was in the answer')
  })

  test('a single message opens for a browser that holds the marker', async () => {
    const sent = await rig.sms.send(PHONE, `${CODE} is your Dorado Metals code.`)
    const held = await marker(rig)
    const res = await get(rig, `/api/account/messages/${sent.provider_sid}`, {
      cookies: [pendingFor(PHONE), held],
    })
    assert.equal(res.status, 200)
    assert.match(res.headers['content-type'] ?? '', /text\/html/)
    assert.match(res.text, /data-testid="sms-message"/)
    assert.match(res.text, new RegExp(CODE))
  })

  test('with the marker, a message sent to someone else is still a 404', async () => {
    const sent = await rig.sms.send(OTHER_PHONE, 'code 999999')
    const held = await marker(rig)
    const res = await get(rig, `/api/account/messages/${sent.provider_sid}`, {
      cookies: [pendingFor(PHONE), held],
    })
    assert.equal(res.status, 404)
  })

  test('auth_fakes reports no fake to a browser that holds no marker', async () => {
    const res = await get(rig, '/api/account/auth_fakes')
    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { sms: false, email: false })
  })

  test('auth_fakes reports the real state to a browser that holds the marker', async () => {
    const held = await marker(rig)
    const res = await get(rig, '/api/account/auth_fakes', { cookies: [held] })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { sms: true, email: true })
  })

  const refusedKeys: [name: string, query: string][] = [
    ['a wrong key of the right length', `key=${WRONG_SAME_LENGTH}`],
    ['a short key', 'key=short'],
    ['the first 32 characters of the key', `key=${KEY.slice(0, 32)}`],
    ['the key with a character added', `key=${KEY}x`],
    ['an empty key', 'key='],
    ['no key', ''],
    ['two keys', `key=${KEY}&key=${KEY}`],
    ['a key given as an object', `key[a]=${KEY}`],
  ]

  for (const [name, query] of refusedKeys) {
    test(`readback_key answers 404 and sets no cookie for ${name}`, async () => {
      const res = await get(rig, `/api/account/readback_key${query ? `?${query}` : ''}`)
      assertQuiet404(res, name)
    })
  }

  test('readback_key sends the browser home with the marker for the right key', async () => {
    const res = await get(rig, `/api/account/readback_key?key=${KEY}`)
    assert.equal(res.status, 303)
    assert.equal(new URL(res.headers.location ?? '').href, new URL(ORIGIN).href)
    assert.equal(String(res.headers.location).includes(KEY), false, 'the key is in the Location')
    assert.match(String(res.headers['cache-control'] ?? ''), noStore)
    assert.equal(res.headers['referrer-policy'], 'no-referrer')
    assert.equal(setCookies(res).filter((line) => line.startsWith(`${COOKIE}=`)).length, 1)
  })

  test('the marker cookie is http-only, same-site lax, secure on https, host only, for 30 days', async () => {
    // The API sits behind a proxy that terminates https and says so.
    const res = await request(rig.app)
      .get('/api/account/readback_key')
      .query({ key: KEY })
      .set('X-Forwarded-Proto', 'https')
    assert.equal(res.status, 303)
    const line = readbackLine(res)
    assert.ok(line, `no ${COOKIE} cookie was set`)
    assert.match(line, /;\s*HttpOnly/i)
    assert.match(line, /;\s*SameSite=Lax/i)
    assert.match(line, /;\s*Secure/i)
    assert.doesNotMatch(line, /;\s*Domain=/i, 'the cookie is not host only')
    assert.match(line, /;\s*Max-Age=2592000(;|$)/i)
  })

  // The 303 goes to FRONTEND_URL and nowhere else: no query value changes it.
  const REDIRECT_PARAMS = ['next', 'redirect', 'returnTo', 'url', 'callbackURL', 'redirect_uri']
  const FOREIGN_TARGETS = ['https://other.example/', '//other.example/', '/api/account/me']

  for (const param of REDIRECT_PARAMS) {
    test(`readback_key goes to FRONTEND_URL whatever ${param} says`, async () => {
      for (const target of FOREIGN_TARGETS) {
        const res = await get(
          rig,
          `/api/account/readback_key?key=${KEY}&${param}=${encodeURIComponent(target)}`
        )
        assert.equal(res.status, 303, `${param}=${target}: answered ${res.status}`)
        assert.equal(res.headers.location, ORIGIN, `${param}=${target}: the Location moved`)
        assert.equal(setCookies(res).filter((line) => line.startsWith(`${COOKIE}=`)).length, 1)
      }
    })
  }

  test('readback_key goes to FRONTEND_URL when the redirect value comes before the key', async () => {
    const res = await get(
      rig,
      `/api/account/readback_key?next=${encodeURIComponent('https://other.example/')}&key=${KEY}`
    )
    assert.equal(res.status, 303)
    assert.equal(res.headers.location, ORIGIN)
  })

  test('readback_key with a wrong key and a redirect value answers 404, sets no cookie and does not redirect', async () => {
    for (const param of REDIRECT_PARAMS) {
      const res = await get(
        rig,
        `/api/account/readback_key?key=${WRONG_SAME_LENGTH}&${param}=${encodeURIComponent('https://other.example/')}`
      )
      assertQuiet404(res, `a wrong key with ${param}`)
      assert.equal(res.headers.location, undefined, `${param}: a refused key still redirected`)
    }
  })

  const twoKeys: [name: string, query: string][] = [
    ['the right key twice', `key=${KEY}&key=${KEY}`],
    ['the right key and a wrong key', `key=${KEY}&key=${WRONG_SAME_LENGTH}`],
    ['a wrong key and the right key', `key=${WRONG_SAME_LENGTH}&key=${KEY}`],
  ]

  for (const [name, query] of twoKeys) {
    for (const param of ['next', 'redirect']) {
      test(`readback_key answers 404 and sets no cookie for ${name} with ${param}`, async () => {
        const res = await get(
          rig,
          `/api/account/readback_key?${query}&${param}=${encodeURIComponent('https://other.example/')}`
        )
        assertQuiet404(res, `${name} with ${param}`)
        assert.equal(res.headers.location, undefined, `${name}: a refused key still redirected`)
      })
    }
  }

  // FRONTEND_URL is https, so the cookie is secure with or without a header
  // from a proxy. A cookie keyed on the request header alone fails these two.
  test('the marker cookie is secure when FRONTEND_URL is https, with no forwarded protocol header', async () => {
    const res = await request(rig.app).get('/api/account/readback_key').query({ key: KEY })
    assert.equal(res.status, 303)
    assert.equal(res.headers['x-forwarded-proto'], undefined)
    const line = readbackLine(res)
    assert.ok(line, `no ${COOKIE} cookie was set`)
    assert.match(line, /;\s*Secure/i, 'the marker for an https origin is not secure')
  })

  test('the marker cookie is secure when FRONTEND_URL is https, even if a proxy says http', async () => {
    const res = await request(rig.app)
      .get('/api/account/readback_key')
      .query({ key: KEY })
      .set('X-Forwarded-Proto', 'http')
    assert.equal(res.status, 303)
    const line = readbackLine(res)
    assert.ok(line, `no ${COOKIE} cookie was set`)
    assert.match(line, /;\s*Secure/i, 'the marker for an https origin is not secure')
  })

  test('the marker is 64 hex characters, never the key and never containing it', async () => {
    const value = valueOf(await marker(rig))
    assert.match(value, /^[0-9a-f]{64}$/)
    assert.notEqual(value, KEY)
    assert.equal(value.includes(KEY), false)
    assert.equal(decodeURIComponent(value).includes(KEY), false)
  })

  test('the marker for one key is the same value each time it is earned', async () => {
    assert.equal(valueOf(await marker(rig)), valueOf(await marker(rig)))
  })

  const notMarkers: [name: string, value: string][] = [
    ['64 hex characters nobody computed', 'a'.repeat(64)],
    ['the key itself', KEY],
    ['a value of the wrong length', 'abc'],
    ['an empty value', ''],
    ['a value one character short of a marker', 'f'.repeat(63)],
    ['a value one character over a marker', 'f'.repeat(65)],
  ]

  for (const [name, value] of notMarkers) {
    test(`last_code answers 404 to ${name} in place of the marker`, async () => {
      await sendCode(rig)
      const res = await get(rig, '/api/account/last_code', {
        cookies: [pendingFor(PHONE), `${COOKIE}=${value}`],
      })
      assert.equal(res.status, 404)
      assert.equal(res.text.includes(CODE), false, 'the code was in the answer')
    })
  }

  test('messages answers 404 to a value that is not the marker', async () => {
    await sendCode(rig)
    const res = await get(rig, '/api/account/messages', {
      cookies: [pendingFor(PHONE), `${COOKIE}=${'a'.repeat(64)}`],
    })
    assert.equal(res.status, 404)
  })

  // A marker that is not a valid escape is a marker nobody earned: the same
  // answer as no marker, and never a 500.
  for (const broken of BROKEN_ESCAPES) {
    test(`a marker cookie of ${broken} is read as absent on every read-back route`, async () => {
      const sent = await rig.sms.send(PHONE, `${CODE} is your Dorado Metals code.`)
      const routes = [
        '/api/account/last_code',
        '/api/account/messages',
        `/api/account/messages/${sent.provider_sid}`,
        '/api/account/auth_fakes',
      ]
      for (const url of routes) {
        const absent = await get(rig, url, { cookies: [pendingFor(PHONE)] })
        const res = await get(rig, url, { cookies: [pendingFor(PHONE), `${COOKIE}=${broken}`] })
        assert.notEqual(res.status, 500, `${url}: a broken marker made a 500`)
        assert.equal(res.status, absent.status, `${url}: not the answer of no marker`)
        assert.equal(res.text, absent.text, `${url}: not the body of no marker`)
        assert.equal(res.text.includes(CODE), false, `${url}: the code was in the answer`)
      }
    })

    test(`with the marker, a last_code_to cookie of ${broken} is read as absent`, async () => {
      await sendCode(rig)
      const held = await marker(rig)
      const absent = await get(rig, '/api/account/last_code', { cookies: [held] })
      const res = await get(rig, '/api/account/last_code', {
        cookies: [`${PENDING_COOKIE}=${broken}`, held],
      })
      assert.notEqual(res.status, 500, 'a broken destination cookie made a 500')
      assert.equal(res.status, absent.status)
      assert.deepEqual(res.body, absent.body)
    })
  }
})

// ---------------------------------------------------------------------------
// The gate is on and the origin is http on loopback: the marker is not secure,
// with or without a header from a proxy that says http.
// ---------------------------------------------------------------------------

describe('the gate is on and FRONTEND_URL is an http origin', () => {
  let rig: Rig
  beforeAll(async () => {
    rig = await boot({ READBACK_KEY: KEY, FRONTEND_URL: 'http://127.0.0.1:3000' })
  }, BOOT_MS)

  test('the marker is not secure with no forwarded protocol header', async () => {
    const res = await request(rig.app).get('/api/account/readback_key').query({ key: KEY })
    assert.equal(res.status, 303)
    const line = readbackLine(res)
    assert.ok(line, `no ${COOKIE} cookie was set`)
    assert.doesNotMatch(line, /;\s*Secure/i, 'the marker for an http origin is secure')
  })

  test('the marker is not secure when a proxy says http', async () => {
    const res = await request(rig.app)
      .get('/api/account/readback_key')
      .query({ key: KEY })
      .set('X-Forwarded-Proto', 'http')
    assert.equal(res.status, 303)
    const line = readbackLine(res)
    assert.ok(line, `no ${COOKIE} cookie was set`)
    assert.doesNotMatch(line, /;\s*Secure/i, 'the marker for an http origin is secure')
  })

  test('the marker is secure when the request itself arrived over https', async () => {
    const res = await request(rig.app)
      .get('/api/account/readback_key')
      .query({ key: KEY })
      .set('X-Forwarded-Proto', 'https')
    assert.equal(res.status, 303)
    const line = readbackLine(res)
    assert.ok(line, `no ${COOKIE} cookie was set`)
    assert.match(line, /;\s*Secure/i)
  })
})

// ---------------------------------------------------------------------------
// A new key makes every old marker worthless.
// ---------------------------------------------------------------------------

test('a marker made with another key is refused', { timeout: BOOT_MS }, async () => {
  const first = await boot({ READBACK_KEY: KEY, FRONTEND_URL: ORIGIN })
  const old = await marker(first)

  const second = await boot({ READBACK_KEY: OTHER_KEY, FRONTEND_URL: ORIGIN })
  await sendCode(second)
  const refused = await get(second, '/api/account/last_code', { cookies: [pendingFor(PHONE), old] })
  assert.equal(refused.status, 404, 'a marker made with the old key was accepted')
  assert.equal(refused.text.includes(CODE), false)

  const fresh = await marker(second, OTHER_KEY)
  assert.notEqual(valueOf(fresh), valueOf(old), 'two keys made the same marker')
  const accepted = await get(second, '/api/account/last_code', {
    cookies: [pendingFor(PHONE), fresh],
  })
  assert.equal(accepted.status, 200)
  assert.equal(accepted.body.code, CODE)

  const wrongNow = await get(second, `/api/account/readback_key?key=${KEY}`)
  assertQuiet404(wrongNow, 'the old key')
})

// ---------------------------------------------------------------------------
// An http origin: the cookie is not marked secure.
// ---------------------------------------------------------------------------

test('a marker for an http origin is not marked secure', { timeout: BOOT_MS }, async () => {
  const rig = await boot({ READBACK_KEY: KEY, FRONTEND_URL: LOOPBACK })
  const res = await request(rig.app).get('/api/account/readback_key').query({ key: KEY })
  assert.equal(res.status, 303)
  const line = readbackLine(res)
  assert.ok(line, `no ${COOKIE} cookie was set`)
  assert.doesNotMatch(line, /;\s*Secure/i)
  assert.match(line, /;\s*HttpOnly/i)
  assert.equal(new URL(res.headers.location ?? '').href, new URL(LOOPBACK).href)
})

// ---------------------------------------------------------------------------
// The gate is off: no key, and a loopback origin. Local development and the
// test suite. Every route is as it was.
// ---------------------------------------------------------------------------

describe('the gate is off: no key and a loopback origin', () => {
  let rig: Rig
  beforeAll(async () => {
    rig = await boot({ FRONTEND_URL: LOOPBACK })
  }, BOOT_MS)
  beforeEach(() => forget(rig))

  test('last_code answers the code with no marker', async () => {
    await sendCode(rig)
    const res = await get(rig, '/api/account/last_code', { cookies: [pendingFor(PHONE)] })
    assert.equal(res.status, 200)
    assert.equal(res.body.code, CODE)
  })

  test('the admin query form of last_code still needs an admin and needs no marker', async () => {
    await sendCode(rig)
    const url = `/api/account/last_code?number=${encodeURIComponent(PHONE)}`
    const admin = await get(rig, url, { who: 'admin' })
    assert.equal(admin.status, 200)
    assert.equal(admin.body.code, CODE)
    assert.equal((await get(rig, url, { who: 'user' })).status, 403)
    assert.equal((await get(rig, url)).status, 401)
  })

  test('messages lists the pending destination with no marker', async () => {
    await sendCode(rig)
    const res = await get(rig, '/api/account/messages', { cookies: [pendingFor(PHONE)] })
    assert.equal(res.status, 200)
    assert.equal(res.body.length, 1)
  })

  test('a single message opens with no marker', async () => {
    const sent = await rig.sms.send(PHONE, `${CODE} is your Dorado Metals code.`)
    const res = await get(rig, `/api/account/messages/${sent.provider_sid}`, {
      cookies: [pendingFor(PHONE)],
    })
    assert.equal(res.status, 200)
    assert.match(res.text, new RegExp(CODE))
  })

  test('auth_fakes reports the real state with no marker', async () => {
    const res = await get(rig, '/api/account/auth_fakes')
    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { sms: true, email: true })
  })

  test('readback_key is not mounted: there is no key to show', async () => {
    const res = await get(rig, `/api/account/readback_key?key=${KEY}`)
    assert.equal(res.status, 404)
    assert.deepEqual(setCookies(res), [])
  })

  // A cookie that is not a valid escape is read as absent: the answer of a
  // request with no such cookie, never a 500.
  for (const broken of BROKEN_ESCAPES) {
    test(`last_code reads a last_code_to cookie of ${broken} as absent`, async () => {
      await sendCode(rig)
      const absent = await get(rig, '/api/account/last_code')
      assert.equal(absent.status, 200)
      assert.deepEqual(absent.body, { code: null })
      const res = await get(rig, '/api/account/last_code', {
        cookies: [`${PENDING_COOKIE}=${broken}`],
      })
      assert.notEqual(res.status, 500, 'a cookie that is not a valid escape made a 500')
      assert.equal(res.status, absent.status)
      assert.deepEqual(res.body, absent.body)
    })
  }

  test('a good last_code_to cookie beside a broken one of another name still works', async () => {
    await sendCode(rig)
    const res = await get(rig, '/api/account/last_code', {
      cookies: [`other=${BROKEN_ESCAPES[0]}`, pendingFor(PHONE)],
    })
    assert.equal(res.status, 200)
    assert.equal(res.body.code, CODE)
  })
})

for (const origin of ['http://127.0.0.1:3000', 'http://[::1]:3000', 'http://localhost']) {
  test(
    `${origin} is a loopback origin: with no key, read-back works as it did`,
    { timeout: BOOT_MS },
    async () => {
      const rig = await boot({ FRONTEND_URL: origin })
      await sendCode(rig)
      const res = await get(rig, '/api/account/last_code', { cookies: [pendingFor(PHONE)] })
      assert.equal(res.status, 200)
      assert.equal(res.body.code, CODE)
      const fakes = await get(rig, '/api/account/auth_fakes')
      assert.deepEqual(fakes.body, { sms: true, email: true })
    }
  )
}

test(
  'an origin whose host only begins with localhost is not loopback',
  { timeout: BOOT_MS },
  async () => {
    const rig = await boot({ FRONTEND_URL: 'http://localhost.example.test' })
    await sendCode(rig)
    const res = await get(rig, '/api/account/last_code', { cookies: [pendingFor(PHONE)] })
    assert.equal(res.status, 404)
    assert.deepEqual((await get(rig, '/api/account/auth_fakes')).body, { sms: false, email: false })
  }
)

// ---------------------------------------------------------------------------
// No key, and an origin that is not loopback: the read-back routes are not
// mounted, and auth_fakes reports no fake.
// ---------------------------------------------------------------------------

describe('no key and an origin that is not loopback', () => {
  let rig: Rig
  beforeAll(async () => {
    rig = await boot({ FRONTEND_URL: ORIGIN })
  }, BOOT_MS)
  beforeEach(() => forget(rig))

  test('last_code answers 404, in both forms', async () => {
    await sendCode(rig)
    const cookie = await get(rig, '/api/account/last_code', { cookies: [pendingFor(PHONE)] })
    assert.equal(cookie.status, 404)
    const admin = await get(rig, `/api/account/last_code?number=${encodeURIComponent(PHONE)}`, {
      who: 'admin',
    })
    assert.equal(admin.status, 404)
    assert.equal(admin.text.includes(CODE), false)
  })

  test('messages and a single message answer 404', async () => {
    const sent = await rig.sms.send(PHONE, `${CODE} is your Dorado Metals code.`)
    const list = await get(rig, '/api/account/messages', { cookies: [pendingFor(PHONE)] })
    assert.equal(list.status, 404)
    const one = await get(rig, `/api/account/messages/${sent.provider_sid}`, {
      cookies: [pendingFor(PHONE)],
    })
    assert.equal(one.status, 404)
  })

  test('auth_fakes reports no fake', async () => {
    const res = await get(rig, '/api/account/auth_fakes')
    assert.equal(res.status, 200)
    assert.deepEqual(res.body, { sms: false, email: false })
  })

  test('readback_key is not mounted: any key answers 404 and sets no cookie', async () => {
    const res = await get(rig, `/api/account/readback_key?key=${KEY}`)
    assert.equal(res.status, 404)
    assert.deepEqual(setCookies(res), [])
  })
})

// ---------------------------------------------------------------------------
// Production: the read-back routes are not mounted, key or no key.
// ---------------------------------------------------------------------------

describe('production', () => {
  let rig: Rig
  beforeAll(async () => {
    rig = await boot({ NODE_ENV: 'production', READBACK_KEY: KEY, FRONTEND_URL: ORIGIN })
  }, BOOT_MS)
  beforeEach(() => forget(rig))

  test('last_code, messages and a single message answer 404', async () => {
    await sendCode(rig)
    const held = `${COOKIE}=${'a'.repeat(64)}`
    const cookies = [pendingFor(PHONE), held]
    assert.equal((await get(rig, '/api/account/last_code', { cookies })).status, 404)
    assert.equal(
      (
        await get(rig, `/api/account/last_code?number=${encodeURIComponent(PHONE)}`, {
          who: 'admin',
          cookies,
        })
      ).status,
      404
    )
    assert.equal((await get(rig, '/api/account/messages', { cookies })).status, 404)
    assert.equal((await get(rig, '/api/account/messages/anything', { cookies })).status, 404)
  })

  test('readback_key answers 404 and sets no cookie even for the right key', async () => {
    const res = await get(rig, `/api/account/readback_key?key=${KEY}`)
    assert.equal(res.status, 404)
    assert.deepEqual(setCookies(res), [])
  })
})

// ---------------------------------------------------------------------------
// The key never reaches a log line.
// ---------------------------------------------------------------------------

describe('the request log', () => {
  const lines: string[] = []

  test('never holds the value of key, right or wrong', { timeout: BOOT_MS }, async () => {
    lines.length = 0
    const sink = new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk))
        done()
      },
    })
    const spies = (['log', 'info', 'warn', 'error'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '))
      })
    )
    vi.resetModules()
    vi.doMock('#shared/logging/logger.ts', async () => {
      const actual = await vi.importActual<typeof import('#shared/logging/logger.ts')>(
        '#shared/logging/logger.ts'
      )
      return { ...actual, logger: pino({ level: 'info', redact: actual.REDACT }, sink) }
    })
    try {
      const rig = await boot({ READBACK_KEY: KEY, FRONTEND_URL: ORIGIN })
      const wrong = 'wrong-readback-fixture-key-9999999999'

      const probe = await get(rig, '/api/account/auth_fakes')
      assert.equal(probe.status, 200)

      await get(rig, `/api/account/readback_key?key=${KEY}`)
      await get(rig, `/api/account/readback_key?key=${wrong}`)
      await get(rig, `/api/account/readback_key?key=${encodeURIComponent(KEY)}&x=1`)

      const written = lines.join('\n')
      assert.ok(
        written.includes('auth_fakes'),
        'the capture saw no request line, so a clean result would prove nothing'
      )
      assert.equal(written.includes(KEY), false, 'the read-back key reached a log line')
      assert.equal(
        written.includes(encodeURIComponent(KEY)),
        false,
        'the encoded key reached a log line'
      )
      assert.equal(
        written.includes(wrong),
        false,
        'a key that was shown and refused reached a log line'
      )
    } finally {
      vi.doUnmock('#shared/logging/logger.ts')
      for (const spy of spies) spy.mockRestore()
    }
  })
})
