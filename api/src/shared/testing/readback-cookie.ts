import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import request from 'supertest'
import { LAST_CODE_COOKIE } from '#accounts/auth/rules.ts'

// Test support for the cookie that tells the read-back routes which
// destination a browser asked a code for. A test takes the server's own cookie
// by asking for a code through the route that sends one. It then changes that
// value in one way at a time. These helpers know only this much of the value:
// it holds the destination, and it ends with a MAC part (one `.`, `:`, `|` or
// `~` before a run of at least 32 characters of hex or base64).

type App = Parameters<typeof request>[0]

export type Destination = { channel: 'sms' | 'email'; destination: string }

const body = (to: Destination) =>
  to.channel === 'sms'
    ? { channel: 'sms', phone_number: to.destination, captcha_token: 't' }
    : { channel: 'email', email: to.destination, captcha_token: 't' }

// The cookie as a browser sends it back: `name=value`, with the value as the
// server wrote it. The test must run inside a pinned transaction: the send
// writes a throttle row.
export async function askForCode(app: App, to: Destination): Promise<string> {
  const res = await request(app).post('/api/account/send_code').send(body(to))
  assert.equal(res.status, 200, `send_code answered ${res.status}: ${res.text.slice(0, 120)}`)
  const raw = res.headers['set-cookie'] as unknown as string[] | string | undefined
  const lines = Array.isArray(raw) ? raw : raw ? [raw] : []
  const line = lines.find((entry) => entry.startsWith(`${LAST_CODE_COOKIE}=`))
  assert.ok(line, 'send_code did not set the read-back cookie')
  return line.split(';')[0]!
}

export const valueOf = (cookie: string): string =>
  decodeURIComponent(cookie.slice(cookie.indexOf('=') + 1))

export const cookieWith = (value: string): string =>
  `${LAST_CODE_COOKIE}=${encodeURIComponent(value)}`

// The plain form that was written by hand before the cookie was signed.
export const plainCookie = (to: Destination): string =>
  cookieWith(`${to.channel}:${to.destination}`)

const spellings = (text: string): string[] => {
  const bytes = Buffer.from(text)
  return [
    text,
    encodeURIComponent(text),
    bytes.toString('base64url'),
    bytes.toString('base64'),
    bytes.toString('hex'),
  ]
}

// The destination as the value may hold it: by itself, or after its channel.
const namings = (to: Destination): string[] => [to.destination, `${to.channel}:${to.destination}`]

// The server's cookie with the destination it names changed for another one:
// the MAC part stays as the server wrote it. The destination is found in the
// value as plain text, escaped text, base64 or hex, by itself or after its
// channel.
export function movedTo(cookie: string, from: Destination, to: Destination): string {
  const value = valueOf(cookie)
  const before = namings(from).flatMap(spellings)
  const after = namings(to).flatMap(spellings)
  const found = before.findIndex((spelling) => value.includes(spelling))
  assert.ok(found >= 0, 'the cookie value does not hold the destination it was asked for')
  return cookieWith(value.replace(before[found]!, after[found]!))
}

const SEPARATORS = ['.', '|', '~', ':']
const MAC_SHAPE = /^[A-Za-z0-9_+/=-]{32,}$/

// The value cut in front of its MAC part. A cookie with no such part fails
// here, which is the first thing a signed cookie must have.
export function macPartOf(cookie: string): { head: string; mac: string; separator: string } {
  const value = valueOf(cookie)
  const at = Math.max(...SEPARATORS.map((separator) => value.lastIndexOf(separator)))
  const mac = at >= 0 ? value.slice(at + 1) : ''
  assert.ok(
    at >= 0 && MAC_SHAPE.test(mac),
    'the cookie value holds no MAC part: it ends with no run of 32 or more characters of hex or base64 after a separator'
  )
  return { head: value.slice(0, at), mac, separator: value[at]! }
}

const OTHER_KEY = Buffer.from('a key that only this test holds, not the one of the server')

// The same cookie with the MAC part made by a key of the test's own, in the
// same encoding and of the same length as the server's.
export function signedUnderAnotherKey(cookie: string): string {
  const { head, mac, separator } = macPartOf(cookie)
  const digest = createHmac('sha256', OTHER_KEY).update(head).digest()
  const spelled = /^[0-9a-f]+$/i.test(mac)
    ? digest.toString('hex')
    : /^[A-Za-z0-9_-]+$/.test(mac)
      ? digest.toString('base64url')
      : digest.toString('base64')
  const other = spelled.slice(0, mac.length).padEnd(mac.length, 'A')
  assert.notEqual(other, mac, 'the made MAC equals the server MAC')
  return cookieWith(`${head}${separator}${other}`)
}
