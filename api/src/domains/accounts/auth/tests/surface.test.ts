import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { Server } from 'node:http'
import net from 'node:net'
import request from 'supertest'
import pool from '#pool'
import { auth } from '#accounts/auth/client.ts'

// The auth router answers only the (method, path) pairs the product calls.
// Every other pair under /api/auth answers 404 with an empty body, and the
// auth handler is never reached. The pairs below are the decision, spelled out
// here on purpose: the list the app exports must equal them.

type Pair = readonly [method: string, path: string]

const LISTED: readonly Pair[] = [
  ['GET', '/get-session'],
  ['POST', '/sign-out'],
  ['POST', '/sign-in/social'],
  ['GET', '/callback/google'],
  ['GET', '/error'],
]

// The one pair under /api/auth that the app answers with its own handler,
// mounted before the auth router. It is not on the list and it is not refused.
const OWN_HANDLER = 'POST /stripe/webhook'

// Every other pair the installed better-auth exposes, as a decision on record.
// A pair that a plugin or an upgrade adds is on neither list until someone
// decides: the census below fails and names it. The parameters keep the
// library's own spelling (`:id`, `:token`).
const REFUSED = new Set<string>([
  'GET /account-info',
  'POST /admin/ban-user',
  'POST /admin/create-user',
  'GET /admin/get-user',
  'POST /admin/has-permission',
  'POST /admin/impersonate-user',
  'GET /admin/list-users',
  'POST /admin/list-user-sessions',
  'POST /admin/remove-user',
  'POST /admin/revoke-user-session',
  'POST /admin/revoke-user-sessions',
  'POST /admin/set-role',
  'POST /admin/set-user-password',
  'POST /admin/stop-impersonating',
  'POST /admin/unban-user',
  'POST /admin/update-user',
  'POST /callback/:id',
  'POST /change-email',
  'POST /change-password',
  'POST /delete-anonymous-user',
  'POST /delete-user',
  'GET /delete-user/callback',
  'POST /email-otp/change-email',
  'POST /email-otp/check-verification-otp',
  'POST /email-otp/request-email-change',
  'POST /email-otp/request-password-reset',
  'POST /email-otp/reset-password',
  'POST /email-otp/send-verification-otp',
  'POST /email-otp/verify-email',
  'POST /forget-password/email-otp',
  'POST /get-access-token',
  'POST /get-session',
  'POST /link-social',
  'GET /list-accounts',
  'GET /list-sessions',
  'GET /ok',
  'POST /phone-number/request-password-reset',
  'POST /phone-number/reset-password',
  'POST /phone-number/send-otp',
  'POST /phone-number/verify',
  'POST /refresh-token',
  'POST /request-password-reset',
  'POST /reset-password',
  'GET /reset-password/:token',
  'POST /revoke-other-sessions',
  'POST /revoke-session',
  'POST /revoke-sessions',
  'POST /send-verification-email',
  'POST /sign-in/anonymous',
  'POST /sign-in/email',
  'POST /sign-in/email-otp',
  'POST /sign-in/phone-number',
  'POST /sign-up/email',
  'POST /unlink-account',
  'POST /update-session',
  'POST /update-user',
  'POST /verify-password',
  'GET /verify-email',
])

type Handler = (request: Request) => Promise<Response>

// toNodeHandler keeps the handler it was given when the app is built, so the
// recorder goes in before the app is imported. In the recording mode a request
// that reaches the handler is answered 200 and never touches better-auth, the
// database or a provider. In the passthrough mode the real handler answers.
// What the handler was handed: the method, and the URL that better-auth routes
// on. The URL is the one the node adapter built, so its pathname is the path
// better-auth answers, whatever path Express parsed.
type Received = { method: string; url: string; pathname: string }

const holder = auth as unknown as { handler: Handler }
const realHandler = holder.handler
const reached: Received[] = []
let passthrough = false
holder.handler = async (incoming) => {
  reached.push({
    method: incoming.method,
    url: incoming.url,
    pathname: new URL(incoming.url).pathname,
  })
  if (passthrough) return realHandler(incoming)
  return new Response('handler reached', { status: 200 })
}

const { default: app } = await import('#app')

// A listening copy of the app on a loopback port, for the request targets that
// supertest cannot spell (it appends the target to its own origin).
const server = await new Promise<Server>((resolve) => {
  const listening = app.listen(0, '127.0.0.1', () => resolve(listening))
})

afterAll(async () => {
  holder.handler = realHandler
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await pool.end()
})

type HeaderMap = Record<string, string>

const send = (verb: string, url: string, headers: HeaderMap = {}) => {
  const req = (() => {
    switch (verb) {
      case 'GET':
        return request(app).get(url)
      case 'POST':
        return request(app).post(url).send({})
      case 'PUT':
        return request(app).put(url).send({})
      case 'PATCH':
        return request(app).patch(url).send({})
      case 'DELETE':
        return request(app).delete(url).send({})
      default:
        throw new Error(`surface.test.ts cannot drive a ${verb} request (${url})`)
    }
  })()
  for (const [name, value] of Object.entries(headers)) req.set(name, value)
  return req
}

type Answer = { status: number; text: string; reached: boolean; received: Received[] }

async function ask(
  verb: string,
  url: string,
  real = false,
  headers: HeaderMap = {}
): Promise<Answer> {
  const before = reached.length
  passthrough = real
  try {
    const res = await send(verb, url, headers)
    return {
      status: res.status,
      text: res.text,
      reached: reached.length > before,
      received: reached.slice(before),
    }
  } finally {
    passthrough = false
  }
}

// The request target goes on the wire exactly as given, so an absolute-form
// target (`GET http://host/path`) can be sent. http.request cannot send one:
// the test setup's network guard builds a URL from the host and the path, and
// the path is not one. A plain socket writes the request line itself.
async function askRaw(verb: string, target: string, headers: HeaderMap = {}): Promise<Answer> {
  const before = reached.length
  const { port } = server.address() as net.AddressInfo
  const fields = { Host: `127.0.0.1:${port}`, Connection: 'close', ...headers }
  const head = [
    `${verb} ${target} HTTP/1.1`,
    ...Object.entries(fields).map(([name, value]) => `${name}: ${value}`),
    '',
    '',
  ].join('\r\n')
  const raw = await new Promise<string>((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port })
    const chunks: Buffer[] = []
    socket.on('connect', () => socket.write(head))
    socket.on('data', (chunk: Buffer) => chunks.push(chunk))
    socket.on('error', reject)
    socket.on('close', () => resolve(Buffer.concat(chunks).toString('latin1')))
  })
  const split = raw.indexOf('\r\n\r\n')
  assert.ok(split !== -1, `no response head came back: ${JSON.stringify(raw)}`)
  const status = Number(/^HTTP\/1\.1 (\d{3})/.exec(raw)?.[1])
  const body = raw.slice(split + 4)
  const text = /^transfer-encoding:\s*chunked/im.test(raw.slice(0, split)) ? dechunk(body) : body
  return { status, text, reached: reached.length > before, received: reached.slice(before) }
}

function dechunk(body: string): string {
  let out = ''
  let rest = body
  for (;;) {
    const eol = rest.indexOf('\r\n')
    const size = parseInt(rest.slice(0, eol), 16)
    if (eol === -1 || !Number.isFinite(size) || size === 0) return out
    out += rest.slice(eol + 2, eol + 2 + size)
    rest = rest.slice(eol + 2 + size + 2)
  }
}

const keyOf = ([method, path]: Pair): string => `${method} ${path}`

const closed = (answer: Answer): boolean =>
  answer.status === 404 && answer.text === '' && !answer.reached

const shown = (answer: Answer): string =>
  `${answer.status}${answer.reached ? ' (the auth handler was reached)' : ''}${
    answer.status === 404 && answer.text !== '' ? ' (the body is not empty)' : ''
  }`

// ---------------------------------------------------------------------------
// The census: better-auth's own endpoint table, walked.
// ---------------------------------------------------------------------------

type Endpoint = { path?: unknown; options?: { method?: unknown } }

type Discovered = { verb: string; pattern: string; requestPath: string }

function discovered(): Discovered[] {
  const found = new Map<string, Discovered>()
  for (const endpoint of Object.values(auth.api as unknown as Record<string, Endpoint>)) {
    if (!endpoint || typeof endpoint.path !== 'string') continue
    const raw = endpoint.options?.method
    const methods = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []
    for (const method of methods) {
      const verbs = method === '*' ? ['GET', 'POST'] : [String(method).toUpperCase()]
      for (const verb of verbs) {
        const requestPath = endpoint.path.replace(/:[A-Za-z0-9_]+/g, 'x').replace(/\*/g, 'x')
        found.set(`${verb} ${endpoint.path}`, { verb, pattern: endpoint.path, requestPath })
      }
    }
  }
  return [...found.values()]
}

const patternMatches = (pattern: string, path: string): boolean =>
  new RegExp(
    `^${pattern
      .split('/')
      .map((part) => (part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      .join('/')}$`
  ).test(path)

async function censusAgainst(listed: readonly Pair[]): Promise<void> {
  const onList = new Set(listed.map(keyOf))
  const pairs = discovered()
  assert.ok(
    pairs.length >= 50,
    `only ${pairs.length} pairs were read from the auth endpoint table - the walk is broken`
  )

  const open: string[] = []
  for (const { verb, requestPath } of pairs) {
    const key = `${verb} ${requestPath}`
    const answer = await ask(verb, `/api/auth${requestPath}`)
    if (key === OWN_HANDLER) {
      if (answer.status === 404 || answer.reached)
        open.push(`${key}: the app's own handler did not answer`)
      continue
    }
    if (onList.has(key)) {
      if (answer.status === 404) open.push(`${key}: on the list, answered 404`)
      continue
    }
    if (!closed(answer)) open.push(`${key}: ${shown(answer)}`)
  }

  assert.equal(
    open.length,
    0,
    `${open.length} of ${pairs.length} paths answer something other than 404 with an empty body:\n` +
      open.join('\n')
  )
}

test('every pair better-auth exposes that is not on the list answers 404 with an empty body', async () => {
  await censusAgainst(LISTED)
})

test('the census holds for the list the app exports', async () => {
  await censusAgainst(await exportedList())
})

test('every pair better-auth exposes is on the list or on the refused list', () => {
  const undecided = discovered()
    .filter(({ verb, pattern }) => {
      const key = `${verb} ${pattern}`
      if (key === OWN_HANDLER || REFUSED.has(key)) return false
      return !LISTED.some(([method, path]) => method === verb && patternMatches(pattern, path))
    })
    .map(({ verb, pattern }) => `${verb} ${pattern}`)
  assert.deepEqual(
    undecided,
    [],
    'these paths exist in better-auth and are neither on the list nor refused: decide each one'
  )
})

test('no pair is both on the list and refused', () => {
  const both = LISTED.map(keyOf).filter((key) => REFUSED.has(key))
  assert.deepEqual(both, [])
})

// ---------------------------------------------------------------------------
// The list.
// ---------------------------------------------------------------------------

type Listed = { method: string; path: string }

async function exportedList(): Promise<readonly Pair[]> {
  // The specifier is a variable so that a missing module fails this test only.
  const specifier = '#accounts/auth/surface.ts'
  const mod = (await import(/* @vite-ignore */ specifier)) as { AUTH_SURFACE?: unknown }
  assert.ok(
    Array.isArray(mod.AUTH_SURFACE),
    'surface.ts must export AUTH_SURFACE: an array of [method, path] pairs'
  )
  return (mod.AUTH_SURFACE as (Pair | Listed)[]).map((entry): Pair => {
    if (Array.isArray(entry)) return [String(entry[0]), String(entry[1])]
    const named = entry as Listed
    return [String(named.method), String(named.path)]
  })
}

test('the list the app exports is the five pairs the product calls', async () => {
  const exported = (await exportedList()).map(keyOf).sort()
  assert.deepEqual(exported, LISTED.map(keyOf).sort())
})

// ---------------------------------------------------------------------------
// Each listed pair reaches the auth handler. These go to the real better-auth:
// none of them writes a row without a session or a provider code.
// ---------------------------------------------------------------------------

for (const pair of LISTED) {
  test(`${keyOf(pair)} is answered by the auth handler, not by the list`, async () => {
    const answer = await ask(pair[0], `/api/auth${pair[1]}`, true)
    assert.equal(answer.reached, true, 'the request never reached the auth handler')
    assert.notEqual(answer.status, 404)
  })
}

test('a query string is not part of the match', async () => {
  const answer = await ask('GET', '/api/auth/get-session?disableCookieCache=true')
  assert.equal(answer.reached, true)
  assert.notEqual(answer.status, 404)
})

// ---------------------------------------------------------------------------
// The match is exact.
// ---------------------------------------------------------------------------

const EXACT: [name: string, verb: string, url: string][] = [
  ['an upper-case path', 'GET', '/api/auth/GET-SESSION'],
  ['a mixed-case path', 'POST', '/api/auth/Sign-Out'],
  ['a trailing slash', 'GET', '/api/auth/get-session/'],
  ['a doubled prefix', 'GET', '/api/auth/api/auth/get-session'],
  ['a doubled slash', 'GET', '/api/auth//get-session'],
  ['an encoded character in the path', 'GET', '/api/auth/get%2Dsession'],
  ['a listed path with the wrong method (POST on a GET path)', 'POST', '/api/auth/error'],
  ['a listed path with the wrong method (GET on a POST path)', 'GET', '/api/auth/sign-out'],
  [
    'a listed path with the wrong method (GET on sign-in/social)',
    'GET',
    '/api/auth/sign-in/social',
  ],
  [
    'a listed path with the wrong method (POST on callback/google)',
    'POST',
    '/api/auth/callback/google',
  ],
  ['a listed path that better-auth also takes by POST', 'POST', '/api/auth/get-session'],
  ['a provider the product does not use', 'GET', '/api/auth/callback/apple'],
  ['a path below a listed path', 'GET', '/api/auth/get-session/extra'],
]

for (const [name, verb, url] of EXACT) {
  test(`${name} answers 404 with an empty body: ${verb} ${url}`, async () => {
    const answer = await ask(verb, url)
    assert.equal(closed(answer), true, `answered ${shown(answer)}`)
  })
}

// ---------------------------------------------------------------------------
// The app's own handler is not the list's business.
// ---------------------------------------------------------------------------

test('POST /api/auth/stripe/webhook is still answered by the app, not by the list', async () => {
  const answer = await ask('POST', '/api/auth/stripe/webhook')
  assert.equal(answer.reached, false, 'the auth handler answered the Stripe webhook')
  assert.equal(answer.status, 400, 'with no stripe-signature the webhook answers 400')
})

// ---------------------------------------------------------------------------
// A sample, by name, across core and each plugin.
// ---------------------------------------------------------------------------

const SAMPLE: [verb: string, path: string][] = [
  // core
  ['POST', '/sign-up/email'],
  ['POST', '/sign-in/email'],
  ['POST', '/update-user'],
  ['POST', '/change-email'],
  ['POST', '/change-password'],
  ['POST', '/delete-user'],
  ['GET', '/list-sessions'],
  ['POST', '/revoke-session'],
  ['POST', '/revoke-sessions'],
  ['POST', '/forget-password'],
  ['POST', '/reset-password'],
  ['POST', '/request-password-reset'],
  ['POST', '/link-social'],
  ['GET', '/list-accounts'],
  ['GET', '/verify-email'],
  ['GET', '/ok'],
  // anonymous
  ['POST', '/sign-in/anonymous'],
  ['POST', '/delete-anonymous-user'],
  // phone number
  ['POST', '/phone-number/send-otp'],
  ['POST', '/phone-number/verify'],
  ['POST', '/sign-in/phone-number'],
  // email otp
  ['POST', '/sign-in/email-otp'],
  ['POST', '/email-otp/send-verification-otp'],
  ['POST', '/email-otp/verify-email'],
  // admin
  ['POST', '/admin/create-user'],
  ['POST', '/admin/impersonate-user'],
  ['POST', '/admin/set-role'],
  ['POST', '/admin/ban-user'],
  ['POST', '/admin/remove-user'],
  ['POST', '/admin/set-user-password'],
  ['GET', '/admin/list-users'],
]

// Each refused path is closed by both methods, not only by the one the product
// would use: the allow list names (method, path) pairs, so a refused path is
// refused whatever the verb.
for (const [, path] of SAMPLE) {
  for (const verb of ['GET', 'POST']) {
    test(`${verb} /api/auth${path} answers 404 with an empty body`, async () => {
      const answer = await ask(verb, `/api/auth${path}`)
      assert.equal(closed(answer), true, `answered ${shown(answer)}`)
    })
  }
}

// ---------------------------------------------------------------------------
// The guard judges the path better-auth will route, not only the path Express
// parsed. better-auth's node adapter builds its URL from the forwarded protocol,
// the Host header and the request target, and the guard builds the same URL.
//
// For a listed request, the handler receives the request's own listed path, or
// the guard answers 404. The recorder sits on the real handler and keeps the URL
// the adapter built. The property is stated once, here, and every case below
// uses it.
// ---------------------------------------------------------------------------

// A listed request is closed, or the handler is handed exactly the request's
// own listed path. A handler handed any other path, or a failure that is neither
// a 404 nor a routed request, breaks the rule.
function assertRoutesOnlyItsOwnPath(answer: Answer, ownPath: string, what: string): void {
  const foreign = answer.received.filter((got) => got.pathname !== ownPath)
  assert.equal(
    foreign.length,
    0,
    `${what}: the auth handler was handed ${foreign.map((got) => got.pathname).join(' ')}, not the request's own ${ownPath} (the URL it got: ${foreign
      .map((got) => got.url)
      .join(' ')})`
  )
  if (answer.reached) return
  assert.equal(
    answer.status,
    404,
    `${what}: the handler was not reached and the answer was ${answer.status}, not 404`
  )
  assert.equal(answer.text, '', `${what}: the 404 has a body`)
}

const ROUTE_HEADERS = [
  'Host',
  'X-Forwarded-Proto',
  'X-Forwarded-Host',
  'X-Forwarded-Port',
  'X-Forwarded-Prefix',
  'Forwarded',
  'X-Original-URL',
  'X-Rewrite-URL',
] as const

const OTHER_PATHS = [
  'http://x/api/auth/ok#',
  'x/api/auth/admin/list-users#',
  'x/api/auth/list-sessions?',
  'https://x/api/auth/phone-number/send-otp#',
  // a backslash is a slash to the URL parser
  'x\\api\\auth\\ok#',
]

// Each value alone, and with a second value after a comma, as a proxy that
// appends to a header would send it.
const HEADER_VALUES = OTHER_PATHS.flatMap((value) => [value, `${value}, https`])

// The shapes a header can take. Forwarded names its parts.
const shapesOf = (header: string, value: string): string[] =>
  header === 'Forwarded' ? [value, `host=${value};proto=https`] : [value]

const LISTED_REQUESTS: [verb: string, path: string][] = [
  ['GET', '/api/auth/get-session'],
  ['POST', '/api/auth/sign-out'],
]

// The test name carries the listed request and the case number; the header and
// its value are in the assertion message, so a failure still shows which shape.
const HEADER_CASES = ROUTE_HEADERS.flatMap((header) =>
  HEADER_VALUES.flatMap((value) => shapesOf(header, value).map((sent) => ({ header, sent })))
)

for (const [verb, path] of LISTED_REQUESTS) {
  HEADER_CASES.forEach(({ header, sent }, index) => {
    test(`${verb} ${path} with header shape ${index + 1} never routes off the list`, async () => {
      const answer = await ask(verb, path, false, { [header]: sent })
      assertRoutesOnlyItsOwnPath(
        answer,
        path,
        `${verb} ${path} with ${header}: ${JSON.stringify(sent)}`
      )
    })
  })
}

// An empty Host header makes the built URL `http:///api/auth/get-session`, which
// the URL parser reads as host `api` and path `/auth/get-session`.
for (const [verb, path] of LISTED_REQUESTS) {
  test(`${verb} ${path} with an empty Host never routes off the list`, async () => {
    const answer = await ask(verb, path, false, { Host: '' })
    assertRoutesOnlyItsOwnPath(answer, path, `${verb} ${path} with an empty Host`)
  })
}

// User info in the Host header lands in the built URL. The rule asks for a 404
// for a name and a password, for a name alone and for a password alone.
const USER_INFO_HOSTS: [label: string, host: string][] = [
  ['a name and a password', 'user:secret@uat-api.example.test'],
  ['a name', 'user@uat-api.example.test'],
  ['a password', ':secret@uat-api.example.test'],
]

for (const [verb, path] of LISTED_REQUESTS) {
  for (const [label, host] of USER_INFO_HOSTS) {
    test(`${verb} ${path} with user info (${label}) in the Host header answers 404 with an empty body`, async () => {
      const answer = await ask(verb, path, false, { Host: host })
      assert.equal(closed(answer), true, `Host ${host}: answered ${shown(answer)}`)
    })
  }
}

// A built URL with no host is not a URL better-auth can route. A scheme that
// takes no host and an empty Host give one; so does a `file` URL on localhost.
test('GET /api/auth/get-session answers 404 when the built URL has no host', async () => {
  const cases: [what: string, headers: HeaderMap][] = [
    ['X-Forwarded-Proto: foo with an empty Host', { 'X-Forwarded-Proto': 'foo', Host: '' }],
    [
      'X-Forwarded-Proto: file with Host: localhost',
      { 'X-Forwarded-Proto': 'file', Host: 'localhost' },
    ],
  ]
  for (const [what, headers] of cases) {
    const answer = await ask('GET', '/api/auth/get-session', false, headers)
    assert.equal(closed(answer), true, `${what}: answered ${shown(answer)}`)
  }
})

// An absolute-form request target is a valid request for a proxy. The adapter
// glues it to the origin it built, and the result is not a URL.
test('an absolute-form target for a listed path answers 404, not 500', async () => {
  const answer = await askRaw('GET', 'http://other.example/api/auth/get-session')
  assert.equal(closed(answer), true, `answered ${shown(answer)}`)
})

test('an absolute-form target for a listed POST path answers 404, not 500', async () => {
  const answer = await askRaw('POST', 'http://other.example/api/auth/sign-out', {
    'Content-Length': '0',
  })
  assert.equal(closed(answer), true, `answered ${shown(answer)}`)
})

test('an absolute-form target with a Host that makes a URL never routes off the list', async () => {
  const answer = await askRaw('GET', 'http://other.example/api/auth/get-session', {
    Host: 'other.example',
  })
  assertRoutesOnlyItsOwnPath(answer, '/api/auth/get-session', 'an absolute-form target')
})

// The adapter reads the request target as a path. A target in absolute form is
// not one, so the guard answers 404 whatever the Host header holds; this Host
// ends in the listed path and a `?`.
test('GET /api/auth/get-session answers 404 when the request target is not a path', async () => {
  const answer = await askRaw('GET', 'http://other.example/api/auth/get-session', {
    Host: 'h/api/auth/get-session?',
  })
  assert.equal(closed(answer), true, `answered ${shown(answer)}`)
})

// ---------------------------------------------------------------------------
// The other side of the same rule: real traffic still reaches the handler, on
// the path it asked for, so that the guard cannot be fixed by closing the door.
// ---------------------------------------------------------------------------

const PLAIN_TRAFFIC: [name: string, headers: HeaderMap][] = [
  [
    'X-Forwarded-Proto: https and a bare host',
    { 'X-Forwarded-Proto': 'https', Host: 'uat-api.example.test' },
  ],
  ['no forwarded header at all', {}],
  ['Host: localhost:3001', { Host: 'localhost:3001' }],
  ['X-Forwarded-Proto: http', { 'X-Forwarded-Proto': 'http' }],
  [
    'X-Forwarded-Proto: https and a host with a port',
    { 'X-Forwarded-Proto': 'https', Host: 'uat-api.example.test:8443' },
  ],
  [
    'X-Forwarded-Proto: https and a bracketed IPv6 host',
    { 'X-Forwarded-Proto': 'https', Host: '[::1]:3001' },
  ],
]

for (const [verb, path] of LISTED_REQUESTS) {
  for (const [name, headers] of PLAIN_TRAFFIC) {
    test(`${verb} ${path} with ${name} reaches the handler on its own path`, async () => {
      const answer = await ask(verb, path, false, headers)
      assert.notEqual(answer.status, 404, 'a request of a plain proxy was closed')
      assert.equal(answer.reached, true, 'the request never reached the auth handler')
      assert.deepEqual(
        answer.received.map((got) => `${got.method} ${got.pathname}`),
        [`${verb} ${path}`]
      )
    })
  }
}
