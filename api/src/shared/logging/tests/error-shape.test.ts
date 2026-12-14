import { test } from 'vitest'
import assert from 'node:assert/strict'
import pino from 'pino'
import { Writable } from 'node:stream'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import axios, { AxiosError, AxiosHeaders } from 'axios'
import pg from 'pg'
import Stripe from 'stripe'
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios'
import { attempt } from '#shared/attempt.ts'
import { observe } from '#shared/observe.ts'
import { buildLogger, logger } from '#shared/logging/logger.ts'
import { httpLogger } from '#shared/logging/http.ts'

// One distinct string per place a value can sit on an error. A line that holds
// none of them holds none of the values.
const MARKERS = {
  auth: 'MARK_AUTH_1',
  header: 'MARK_HEADER_1',
  body: 'MARK_BODY_1',
  param: 'MARK_PARAM_1',
  response: 'MARK_RESPONSE_1',
  responseHeader: 'MARK_RESPONSE_HEADER_1',
  request: 'MARK_REQUEST_1',
}

const PATH = '/v1/transfers'
const BASE_URL = 'https://api.example.test'

type Line = { text: string; err: Record<string, unknown> }
type Serializer = (value: unknown) => unknown

// A stream that keeps each line written to it.
function lineSink(): { lines: string[]; sink: Writable } {
  const lines: string[] = []
  const sink = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk))
      done()
    },
  })
  return { lines, sink }
}

// Writes one error line through the real logger options into a stream at level
// info, and hands back the raw text and the parsed `err` field.
function writeThrough(value: unknown): Line {
  const { lines, sink } = lineSink()
  const log = buildLogger(sink)
  log.level = 'info'
  log.error({ err: value, what: 'call the provider' }, 'call the provider failed')
  assert.equal(lines.length, 1, 'expected exactly one line')
  const text = lines[0]!
  return { text, err: JSON.parse(text).err as Record<string, unknown> }
}

function assertNoMarker(text: string, markers: string[]) {
  for (const marker of markers) {
    assert.equal(text.includes(marker), false, `${marker} reached the log line`)
  }
}

function keysOf(err: Record<string, unknown>): string[] {
  return Object.keys(err).sort()
}

// An HTTP client error built from the real axios classes. Nothing is sent.
function httpClientError(
  overrides: { url?: string; baseURL?: string; params?: Record<string, string> } = {}
): AxiosError {
  const config = {
    method: 'post',
    url: PATH,
    baseURL: BASE_URL,
    headers: new AxiosHeaders({
      Authorization: `Bearer ${MARKERS.header}`,
      'Content-Type': 'application/json',
    }),
    auth: { username: 'svc-user', password: MARKERS.auth },
    data: JSON.stringify({ memo: MARKERS.body }),
    params: { key: MARKERS.param },
    ...overrides,
  } as InternalAxiosRequestConfig
  const response = {
    status: 502,
    statusText: 'Bad Gateway',
    headers: { 'x-reply': MARKERS.responseHeader },
    config,
    data: { error: MARKERS.response },
  } as AxiosResponse
  const request = { _header: `POST ${PATH} HTTP/1.1\r\nAuthorization: Bearer ${MARKERS.request}` }
  return new AxiosError(
    'Request failed with status code 502',
    AxiosError.ERR_BAD_RESPONSE,
    config,
    request,
    response
  )
}

const ALL_HTTP_MARKERS = Object.values(MARKERS)

// The error serializer the logger holds, as pino applies it to the `err` key.
function errSerializerOf(log: pino.Logger): Serializer {
  const held = (log as unknown as Record<symbol, Record<string, Serializer>>)[
    pino.symbols.serializersSym
  ]
  const serializer = held?.err
  assert.equal(typeof serializer, 'function', 'the logger holds no err serializer')
  return serializer!
}

function causeDepth(err: Record<string, unknown>): number {
  let depth = 0
  let node = err
  while (node.cause && typeof node.cause === 'object') {
    depth += 1
    node = node.cause as Record<string, unknown>
  }
  return depth
}

test('a logged HTTP client error holds none of the request or response values', () => {
  const { text } = writeThrough(httpClientError())
  assertNoMarker(text, ALL_HTTP_MARKERS)
})

test('a logged HTTP client error holds status, method and path', () => {
  const { err } = writeThrough(httpClientError())
  assert.equal(err.type, 'AxiosError')
  assert.equal(err.message, 'Request failed with status code 502')
  assert.equal(typeof err.stack, 'string')
  assert.equal(err.code, 'ERR_BAD_RESPONSE')
  assert.equal(err.status, 502)
  assert.equal(err.method, 'POST')
  assert.equal((err.url as string).endsWith(PATH), true)
  assert.equal((err.url as string).includes('?'), false)
  assert.deepEqual(keysOf(err), ['code', 'message', 'method', 'stack', 'status', 'type', 'url'])
})

test('a request URL query string is not written, and the path is', () => {
  const { err, text } = writeThrough(
    httpClientError({ url: `https://host.example/a/b?key=${MARKERS.param}`, baseURL: undefined })
  )
  assert.equal((err.url as string).endsWith('/a/b'), true)
  assert.equal((err.url as string).includes('?'), false)
  assertNoMarker(text, ALL_HTTP_MARKERS)
})

test('the user-info part of a request URL is not written', () => {
  const inUrl = writeThrough(
    httpClientError({ url: `https://svc:${MARKERS.auth}@host.example/a/b`, baseURL: undefined })
  )
  assert.equal((inUrl.err.url as string).endsWith('/a/b'), true)
  assertNoMarker(inUrl.text, ALL_HTTP_MARKERS)

  const inBase = writeThrough(
    httpClientError({ url: '/a/b', baseURL: `https://svc:${MARKERS.auth}@host.example/api` })
  )
  assert.equal((inBase.err.url as string).endsWith('/api/a/b'), true)
  assertNoMarker(inBase.text, ALL_HTTP_MARKERS)
})

test('a relative request URL is written joined to its base URL', () => {
  const { err } = writeThrough(
    httpClientError({ url: '/a/b', baseURL: 'https://host.example/api' })
  )
  assert.equal((err.url as string).endsWith('/api/a/b'), true)
  assert.equal((err.url as string).includes('?'), false)
})

test('a plain error with an extra property holds type, message and stack only', () => {
  class ProviderCallError extends Error {}
  const err = Object.assign(new ProviderCallError('provider call failed'), {
    config: { auth: { password: MARKERS.auth } },
  })
  const line = writeThrough(err)
  assert.equal(line.err.type, 'ProviderCallError')
  assert.equal(line.err.message, 'provider call failed')
  assert.equal(typeof line.err.stack, 'string')
  assertNoMarker(line.text, ALL_HTTP_MARKERS)
  assert.deepEqual(keysOf(line.err), ['message', 'stack', 'type'])
})

test('code is written when it is a string or a number, and left out otherwise', () => {
  const asString = writeThrough(Object.assign(new Error('reset'), { code: 'ECONNRESET' }))
  assert.equal(asString.err.code, 'ECONNRESET')

  const asNumber = writeThrough(Object.assign(new Error('exit'), { code: 3 }))
  assert.equal(asNumber.err.code, 3)

  const asObject = writeThrough(Object.assign(new Error('odd'), { code: { value: MARKERS.body } }))
  assert.equal('code' in asObject.err, false)
  assertNoMarker(asObject.text, ALL_HTTP_MARKERS)
})

test('a logged database error holds constraint, schema, table, column, routine and code, not detail', () => {
  const err = Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
    constraint: 'orders_order_number_key',
    schema: 'orders',
    table: 'orders',
    column: 'order_number',
    routine: '_bt_check_unique',
    detail: `Key (order_number)=(${MARKERS.body}) already exists.`,
    where: `PL/pgSQL function at ${MARKERS.param}`,
    hint: `try ${MARKERS.response}`,
    query: `INSERT INTO orders.orders VALUES ('${MARKERS.auth}')`,
  })
  const { err: line, text } = writeThrough(err)
  assert.equal(line.constraint, 'orders_order_number_key')
  assert.equal(line.table, 'orders')
  assert.equal(line.code, '23505')
  assert.equal(line.schema, 'orders')
  assert.equal(line.column, 'order_number')
  assert.equal(line.routine, '_bt_check_unique')
  assertNoMarker(text, ALL_HTTP_MARKERS)
  assert.deepEqual(keysOf(line), [
    'code',
    'column',
    'constraint',
    'message',
    'routine',
    'schema',
    'stack',
    'table',
    'type',
  ])
})

test('a logged payment provider error holds requestId, statusCode and decline_code, not raw', () => {
  const err = Object.assign(new Error('Your card was declined.'), {
    code: 'card_declined',
    decline_code: 'generic_decline',
    statusCode: 402,
    requestId: 'req_test_123',
    raw: { message: MARKERS.body, headers: { authorization: MARKERS.header } },
    headers: { 'idempotency-key': MARKERS.request },
    payment_intent: { id: 'pi_test_1', client_secret: MARKERS.auth },
    payment_method: { id: 'pm_test_1', card: { last4: MARKERS.param } },
    setup_intent: { id: 'seti_test_1', client_secret: MARKERS.response },
  })
  const { err: line, text } = writeThrough(err)
  assert.equal(line.requestId, 'req_test_123')
  assert.equal(line.statusCode, 402)
  assert.equal(line.decline_code, 'generic_decline')
  assert.equal(line.code, 'card_declined')
  assertNoMarker(text, ALL_HTTP_MARKERS)
  assert.deepEqual(keysOf(line), [
    'code',
    'decline_code',
    'message',
    'requestId',
    'stack',
    'statusCode',
    'type',
  ])
})

test('a cause is written by the same rule: no request values, and its status is there', () => {
  const outer = new Error('payout failed', { cause: httpClientError() })
  const { err, text } = writeThrough(outer)
  assertNoMarker(text, ALL_HTTP_MARKERS)
  const cause = err.cause as Record<string, unknown>
  assert.equal(cause.type, 'AxiosError')
  assert.equal(cause.status, 502)
  assert.equal(cause.method, 'POST')
  assert.equal((cause.url as string).endsWith(PATH), true)
})

// Rule 6: a cause is written to a depth of three. Three causes under the error
// that is logged. Change this one number if the depth counts the logged error.
const CAUSE_DEPTH = 3

test('causes nested five deep are written to a depth of three', () => {
  let deepest: Error = new Error('cause level 5')
  for (let level = 4; level >= 0; level -= 1) {
    const wrapper = new Error(level === 0 ? 'logged error' : `cause level ${level}`, {
      cause: deepest,
    })
    Object.assign(wrapper, { config: { password: `MARK_DEEP_${level}` } })
    deepest = wrapper
  }
  const { err, text } = writeThrough(deepest)
  assert.equal(causeDepth(err), CAUSE_DEPTH)
  assert.equal(text.includes('cause level 1'), true)
  assert.equal(text.includes('cause level 3'), true)
  assert.equal(text.includes('cause level 4'), false)
  assert.equal(text.includes('cause level 5'), false)
  assertNoMarker(
    text,
    [0, 1, 2, 3, 4].map((level) => `MARK_DEEP_${level}`)
  )
})

test('an error that is its own cause is written to the same depth', () => {
  const loop = new Error('loop')
  loop.cause = loop
  const { err } = writeThrough(loop)
  assert.equal(causeDepth(err), CAUSE_DEPTH)
})

test('a thrown string is written as type and message, cut to 200 characters', () => {
  const thrown = Array.from({ length: 500 }, (_unused, index) => String(index % 10)).join('')
  const { err } = writeThrough(thrown)
  assert.equal(err.type, 'string')
  assert.equal((err.message as string).length, 200)
  assert.equal(err.message, thrown.slice(0, 200))
  assert.deepEqual(keysOf(err), ['message', 'type'])
})

test('a thrown object that is not an error is written as type and message only', () => {
  const { err, text } = writeThrough({ config: { auth: { password: MARKERS.auth } } })
  assert.equal(err.type, 'object')
  assert.equal(err.message, '[object Object]')
  assertNoMarker(text, ALL_HTTP_MARKERS)
  assert.deepEqual(keysOf(err), ['message', 'type'])
})

test('the logger built by the one function redacts bank numbers', () => {
  const { lines, sink } = lineSink()
  const log = buildLogger(sink)
  log.level = 'info'
  log.info({ routing_number: '021000021', link: { account_number: '000123456789' } }, 'link')
  const written = lines.join('\n')
  assert.equal(written.includes('021000021'), false)
  assert.equal(written.includes('000123456789'), false)
  assert.ok(written.includes('[REDACTED]'))
})

// attempt() and observe() hand the error to logger.error under the key `err`.
// The stub records the call and passes it on to a logger that writes into a stream,
// so the same call is also read as the line it would write.
function routeErrorsToStream(): { calls: unknown[][]; lines: string[]; restore: () => void } {
  const { lines, sink } = lineSink()
  const log = buildLogger(sink)
  log.level = 'info'
  const original = logger.error.bind(logger)
  const calls: unknown[][] = []
  logger.error = ((...args: unknown[]) => {
    calls.push(args)
    ;(log.error as (...forwarded: unknown[]) => void)(...args)
  }) as unknown as typeof logger.error
  return {
    calls,
    lines,
    restore: () => {
      logger.error = original
    },
  }
}

test('attempt() returns undefined and logs an HTTP client error under the key err', async () => {
  const { calls, lines, restore } = routeErrorsToStream()
  try {
    const boom = httpClientError()
    const result = await attempt('call the provider', async () => {
      throw boom
    })
    assert.equal(result, undefined)
    assert.equal(calls.length, 1)
    const [fields, message] = calls[0]!
    assert.equal((fields as { err: unknown }).err, boom)
    assert.equal((fields as { what: string }).what, 'call the provider')
    assert.equal(message, 'call the provider failed')
    assert.equal(lines.length, 1)
    assertNoMarker(lines[0]!, ALL_HTTP_MARKERS)
    assert.equal(JSON.parse(lines[0]!).err.status, 502)
  } finally {
    restore()
  }
})

test('observe() returns ok false with the message and logs an HTTP client error under the key err', async () => {
  const { calls, lines, restore } = routeErrorsToStream()
  try {
    const boom = httpClientError()
    const result = await observe('call the provider', async () => {
      throw boom
    })
    assert.deepEqual(result, { ok: false, message: boom.message })
    assert.equal(calls.length, 1)
    const [fields] = calls[0]!
    assert.equal((fields as { err: unknown }).err, boom)
    assert.equal(lines.length, 1)
    assertNoMarker(lines[0]!, ALL_HTTP_MARKERS)
    assert.equal(JSON.parse(lines[0]!).err.status, 502)
  } finally {
    restore()
  }
})

test('httpLogger writes a request error through the same serializer as the logger', () => {
  const loggerSerializer = errSerializerOf(logger)
  const requestSerializer = errSerializerOf(httpLogger.logger)
  const errors = [
    httpClientError(),
    Object.assign(new Error('plain'), { config: { password: MARKERS.auth } }),
    new Error('outer', { cause: httpClientError() }),
  ]
  for (const err of errors) {
    const viaRequest = requestSerializer(err)
    assert.deepEqual(viaRequest, loggerSerializer(err))
    assertNoMarker(JSON.stringify(viaRequest), ALL_HTTP_MARKERS)
  }
  const written = requestSerializer(httpClientError()) as Record<string, unknown>
  assert.equal(written.status, 502)
  assert.equal(written.method, 'POST')
})

test('a request URL whose scheme is not a web scheme is written as the scheme alone', () => {
  const withUserInfo = writeThrough(
    httpClientError({ url: `svc:${MARKERS.auth}@host/x`, baseURL: undefined })
  )
  assert.equal(withUserInfo.err.url, 'svc:')
  assertNoMarker(withUserInfo.text, ALL_HTTP_MARKERS)

  const withAuthority = writeThrough(
    httpClientError({ url: `ftp://u:${MARKERS.auth}@host/x`, baseURL: undefined })
  )
  assert.equal(withAuthority.err.url, 'ftp:')
  assertNoMarker(withAuthority.text, ALL_HTTP_MARKERS)
})

// A property whose read throws is left out and the rest of the line is written.
// The stack is formatted on its first read and that read uses the message and the
// name, so it is read once here, before a getter replaces either of them.
function withThrowingGetter(error: Error, key: string): Error {
  void error.stack
  Object.defineProperty(error, key, {
    get() {
      throw new Error('read refused')
    },
    enumerable: true,
    configurable: true,
  })
  return error
}

for (const key of ['code', 'routine', 'requestId', 'isAxiosError']) {
  test(`an error whose ${key} getter throws is written without ${key}, and attempt() returns undefined`, async () => {
    const base =
      key === 'code'
        ? new Error('unreadable property')
        : Object.assign(new Error('unreadable property'), { code: 'E_TEST' })
    const error = withThrowingGetter(base, key)
    const { err, text } = writeThrough(error)
    assert.equal(err.type, 'Error')
    assert.equal(err.message, 'unreadable property')
    assert.equal(typeof err.stack, 'string')
    assert.equal(key in err, false)
    assert.equal(text.includes('read refused'), false)
    assert.deepEqual(
      keysOf(err),
      key === 'code' ? ['message', 'stack', 'type'] : ['code', 'message', 'stack', 'type']
    )

    const { lines, restore } = routeErrorsToStream()
    try {
      const result = await attempt('read the error', async () => {
        throw error
      })
      assert.equal(result, undefined)
      assert.equal(lines.length, 1)
    } finally {
      restore()
    }
  })
}

test('a value whose every read throws is written as an unreadable value, and attempt() returns undefined', async () => {
  const refuse = () => {
    throw new Error('read refused')
  }
  const unreadable = new Proxy(new Error('unreachable'), {
    get: refuse,
    set: refuse,
    has: refuse,
    deleteProperty: refuse,
    ownKeys: refuse,
    getOwnPropertyDescriptor: refuse,
    defineProperty: refuse,
    getPrototypeOf: refuse,
    setPrototypeOf: refuse,
    isExtensible: refuse,
    preventExtensions: refuse,
  } as ProxyHandler<Error>)
  const { err } = writeThrough(unreadable)
  assert.deepEqual(err, { type: 'unreadable', message: '' })

  const { lines, restore } = routeErrorsToStream()
  try {
    const result = await attempt('read the error', async () => {
      throw unreadable
    })
    assert.equal(result, undefined)
    assert.equal(lines.length, 1)
  } finally {
    restore()
  }
})

test('the url of a request URL with a query string is the scheme, host and path exactly', () => {
  const { err, text } = writeThrough(
    httpClientError({ url: `https://host.example/a/b?key=${MARKERS.param}`, baseURL: undefined })
  )
  assert.equal(err.url, 'https://host.example/a/b')
  assertNoMarker(text, ALL_HTTP_MARKERS)
})

test('a fragment of a request URL is not written', () => {
  const { err, text } = writeThrough(
    httpClientError({ url: `https://host.example/a/b#${MARKERS.param}`, baseURL: undefined })
  )
  assert.equal(err.url, 'https://host.example/a/b')
  assertNoMarker(text, ALL_HTTP_MARKERS)
})

test('the user-info part of a request URL that starts with two slashes is not written', () => {
  const { err, text } = writeThrough(
    httpClientError({ url: `//u:${MARKERS.auth}@host.example/a`, baseURL: undefined })
  )
  assert.equal((err.url as string).includes('@'), false)
  assertNoMarker(text, ALL_HTTP_MARKERS)
})

test('a database error from the pg driver holds the named keys and no row value', () => {
  const error = new pg.DatabaseError('duplicate key value violates unique constraint', 100, 'error')
  Object.assign(error, {
    code: '23505',
    constraint: 'orders_order_number_key',
    schema: 'orders',
    table: 'orders',
    column: 'order_number',
    routine: '_bt_check_unique',
    detail: `Key (order_number)=(${MARKERS.body}) already exists.`,
    hint: `try ${MARKERS.header}`,
    where: `PL/pgSQL function at ${MARKERS.param}`,
    internalQuery: `INSERT INTO orders.orders VALUES ('${MARKERS.auth}')`,
  })
  const { err, text } = writeThrough(error)
  assert.equal(err.type, 'DatabaseError')
  assert.equal(err.constraint, 'orders_order_number_key')
  assert.equal(err.table, 'orders')
  assert.equal(err.routine, '_bt_check_unique')
  assert.equal(err.code, '23505')
  assertNoMarker(text, ALL_HTTP_MARKERS)
  assert.deepEqual(keysOf(err), [
    'code',
    'column',
    'constraint',
    'message',
    'routine',
    'schema',
    'stack',
    'table',
    'type',
  ])
})

test('a payment error from the stripe package holds requestId and no raw body or header', () => {
  const raw = {
    type: 'card_error',
    message: 'Your card was declined.',
    code: 'card_declined',
    decline_code: 'generic_decline',
    requestId: 'req_test_123',
    statusCode: 402,
    headers: { authorization: MARKERS.header },
    payment_intent: { id: 'pi_test_1', client_secret: MARKERS.auth },
    payment_method: { id: 'pm_test_1', metadata: { memo: MARKERS.param } },
    setup_intent: { id: 'seti_test_1', client_secret: MARKERS.response },
    detail: MARKERS.body,
  }
  const error = new Stripe.errors.StripeCardError(
    raw as unknown as ConstructorParameters<typeof Stripe.errors.StripeCardError>[0]
  )
  assert.equal(error.requestId, 'req_test_123')
  const { err, text } = writeThrough(error)
  assert.equal(err.type, 'StripeCardError')
  assert.equal(err.requestId, 'req_test_123')
  assert.equal(err.statusCode, 402)
  assert.equal(err.decline_code, 'generic_decline')
  assertNoMarker(text, ALL_HTTP_MARKERS)
  assert.deepEqual(keysOf(err), [
    'code',
    'decline_code',
    'message',
    'requestId',
    'stack',
    'statusCode',
    'type',
  ])
})

const ERROR_KEYS = [
  'type',
  'message',
  'stack',
  'code',
  'status',
  'method',
  'url',
  'constraint',
  'schema',
  'table',
  'column',
  'routine',
  'requestId',
  'statusCode',
  'decline_code',
  'cause',
]

test('an error the HTTP client builds from a refused connection is written without the request values', async () => {
  const server = http.createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => server.close(() => resolve()))

  const failure = await axios
    .request({
      method: 'post',
      url: `http://127.0.0.1:${port}/a/b`,
      auth: { username: 'svc-user', password: MARKERS.auth },
      headers: { Authorization: `Bearer ${MARKERS.header}` },
      params: { key: MARKERS.param },
      data: { memo: MARKERS.body },
      proxy: false,
      timeout: 5000,
    })
    .then(
      () => undefined,
      (caught: unknown) => caught
    )
  assert.equal(axios.isAxiosError(failure), true)
  const { err, text } = writeThrough(failure)
  assertNoMarker(text, ALL_HTTP_MARKERS)
  assert.equal(err.type, 'AxiosError')
  assert.equal(err.method, 'POST')
  assert.equal(err.url, `http://127.0.0.1:${port}/a/b`)
  let level: Record<string, unknown> | undefined = err
  while (level) {
    for (const key of Object.keys(level)) {
      assert.equal(ERROR_KEYS.includes(key), true, `${key} is not a named key`)
    }
    level = level.cause as Record<string, unknown> | undefined
  }
})

test('a request URL that does not parse is written as its scheme alone', () => {
  const inUrl = writeThrough(
    httpClientError({
      url: `https:u:${MARKERS.auth}@host.example:abc/a?k=${MARKERS.param}`,
      baseURL: undefined,
    })
  )
  assert.equal(inUrl.err.url, 'https:')
  assertNoMarker(inUrl.text, ALL_HTTP_MARKERS)

  const inBase = writeThrough(
    httpClientError({ url: '/a', baseURL: `https:u:${MARKERS.auth}@host.example:abc` })
  )
  assert.equal(inBase.err.url, 'https:')
  assertNoMarker(inBase.text, ALL_HTTP_MARKERS)
})

// The one run of attempt() that every unreadable part is held to: the line is
// written and attempt() hands back undefined.
async function attemptWritesOneLine(error: unknown) {
  const { lines, restore } = routeErrorsToStream()
  try {
    const result = await attempt('read the error', async () => {
      throw error
    })
    assert.equal(result, undefined)
    assert.equal(lines.length, 1)
  } finally {
    restore()
  }
}

test('an error whose message getter throws is written without message', async () => {
  const error = withThrowingGetter(
    Object.assign(new Error('unused'), { code: 'E_TEST' }),
    'message'
  )
  const { err, text } = writeThrough(error)
  assert.equal(err.type, 'Error')
  assert.equal(err.code, 'E_TEST')
  assert.equal(typeof err.stack, 'string')
  assert.equal(text.includes('read refused'), false)
  assert.deepEqual(keysOf(err), ['code', 'stack', 'type'])
  await attemptWritesOneLine(error)
})

test('an error whose stack getter throws is written without stack', async () => {
  const error = withThrowingGetter(
    Object.assign(new Error('stack unread'), { code: 'E_TEST' }),
    'stack'
  )
  const { err } = writeThrough(error)
  assert.equal(err.type, 'Error')
  assert.equal(err.message, 'stack unread')
  assert.equal(err.code, 'E_TEST')
  assert.deepEqual(keysOf(err), ['code', 'message', 'type'])
  await attemptWritesOneLine(error)
})

test('an error whose cause getter throws is written without cause', async () => {
  const error = withThrowingGetter(
    Object.assign(new Error('cause unread'), { code: 'E_TEST' }),
    'cause'
  )
  const { err } = writeThrough(error)
  assert.equal(err.type, 'Error')
  assert.equal(err.message, 'cause unread')
  assert.deepEqual(keysOf(err), ['code', 'message', 'stack', 'type'])
  await attemptWritesOneLine(error)
})

test('an error whose constructor getter throws is written with its name as type', async () => {
  const named = Object.assign(new Error('constructor unread'), {
    code: 'E_TEST',
    name: 'NamedFailure',
  })
  const error = withThrowingGetter(named, 'constructor')
  const { err } = writeThrough(error)
  assert.equal(err.type, 'NamedFailure')
  assert.equal(err.message, 'constructor unread')
  assert.deepEqual(keysOf(err), ['code', 'message', 'stack', 'type'])
  await attemptWritesOneLine(error)
})

test('an error whose constructor name is empty is written with its name as type', () => {
  const error = Object.assign(new Error('empty constructor name'), { name: 'NamedFailure' })
  Object.defineProperty(error, 'constructor', { value: { name: '' }, enumerable: true })
  const { err } = writeThrough(error)
  assert.equal(err.type, 'NamedFailure')
})

test('an error whose constructor name and name cannot be read is written with type Error', async () => {
  const error = withThrowingGetter(
    withThrowingGetter(new Error('names unread'), 'constructor'),
    'name'
  )
  const { err } = writeThrough(error)
  assert.equal(err.type, 'Error')
  assert.equal(err.message, 'names unread')
  assert.deepEqual(keysOf(err), ['message', 'stack', 'type'])
  await attemptWritesOneLine(error)
})

test('an HTTP client error whose config getter throws is written without method and url', async () => {
  const error = withThrowingGetter(httpClientError(), 'config')
  const { err, text } = writeThrough(error)
  assert.equal(err.type, 'AxiosError')
  assert.equal(err.message, 'Request failed with status code 502')
  assert.equal(err.code, 'ERR_BAD_RESPONSE')
  assert.equal(err.status, 502)
  assert.deepEqual(keysOf(err), ['code', 'message', 'stack', 'status', 'type'])
  assertNoMarker(text, ALL_HTTP_MARKERS)
  await attemptWritesOneLine(error)
})

test('a thrown object with no prototype is written with the text of its kind, and attempt() returns undefined', async () => {
  const thrown = Object.create(null)
  const { err } = writeThrough(thrown)
  assert.deepEqual(err, { type: 'object', message: '[object Object]' })
  await attemptWritesOneLine(thrown)
})

// The heading of a stack and its frame lines: the frames start at the first line that
// begins with white space and `at `.
function assertInvalidUrlLine(err: Record<string, unknown>, text: string) {
  assert.equal(err.code, 'ERR_INVALID_URL')
  assert.equal(err.message, 'Invalid URL')
  const stack = err.stack as string
  assert.equal(stack.split('\n')[0], `${err.type as string}: Invalid URL`)
  assert.equal(/^\s+at /m.test(stack), true)
  assertNoMarker(text, ALL_HTTP_MARKERS)
}

test('an error the HTTP client builds for a URL it refuses is written without the URL text', async () => {
  const refused = `https:u:pa/${MARKERS.auth}@127.0.0.1/a`
  const failure = await axios.get(refused, { proxy: false, timeout: 5000 }).then(
    () => undefined,
    (caught: unknown) => caught
  )
  assert.equal(axios.isAxiosError(failure), true)
  assert.equal((failure as AxiosError).code, 'ERR_INVALID_URL')
  assert.equal((failure as AxiosError).message.includes(MARKERS.auth), true)

  const { err, text } = writeThrough(failure)
  assert.equal(err.type, 'AxiosError')
  assert.equal(err.url, 'https:')
  assertInvalidUrlLine(err, text)
})

test('an HTTP client error with the code ERR_INVALID_URL is written with its message and stack heading replaced', () => {
  const config = { url: 'https://host.example/a', method: 'get' } as InternalAxiosRequestConfig
  const error = new AxiosError(
    `Invalid URL "https:u:pa/${MARKERS.request}@127.0.0.1/a": missing "//" after protocol`,
    AxiosError.ERR_INVALID_URL,
    config
  )
  assert.equal(error.message.includes(MARKERS.request), true)
  assert.equal(error.stack?.includes(MARKERS.request), true)

  const { err, text } = writeThrough(error)
  assert.equal(err.url, 'https://host.example/a')
  assert.equal(err.method, 'GET')
  assertInvalidUrlLine(err, text)
})

test('an HTTP client error with any other code keeps its message and its stack', () => {
  const rejected = httpClientError()
  rejected.code = AxiosError.ERR_BAD_REQUEST
  const kept = writeThrough(rejected)
  assert.equal(kept.err.code, 'ERR_BAD_REQUEST')
  assert.equal(kept.err.message, rejected.message)
  assert.equal(kept.err.stack, rejected.stack)

  const named = new AxiosError('Invalid URL "https://host.example/x"', AxiosError.ERR_BAD_REQUEST, {
    url: 'https://host.example/x',
    method: 'get',
  } as InternalAxiosRequestConfig)
  const alsoKept = writeThrough(named)
  assert.equal(alsoKept.err.message, 'Invalid URL "https://host.example/x"')
  assert.equal(alsoKept.err.stack, named.stack)
})

test('an HTTP client error whose message got a text in front is still written without the URL text', async () => {
  const refused = `https:u:pa/x at ${MARKERS.auth}@127.0.0.1/a`
  const failure = await axios.get(refused, { proxy: false, timeout: 5000 }).then(
    () => undefined,
    (caught: unknown) => caught
  )
  assert.equal(axios.isAxiosError(failure), true)
  const refusal = failure as AxiosError
  assert.equal(refusal.code, 'ERR_INVALID_URL')
  refusal.message = `request failed: ${refusal.message}`
  assert.equal(refusal.stack?.includes(MARKERS.auth), true)

  const { err, text } = writeThrough(refusal)
  assert.equal(err.message, 'Invalid URL')
  assert.equal((err.stack as string).split('\n')[0], `${err.type as string}: Invalid URL`)
  assertNoMarker(text, ALL_HTTP_MARKERS)
})

test('an HTTP client error whose message holds a line that starts with at is written without that line', () => {
  const error = Object.assign(new Error(`Invalid URL "https:u:pa/x"\n    at ${MARKERS.request}`), {
    isAxiosError: true,
    code: 'ERR_INVALID_URL',
  })
  error.stack = `${error.name}: ${error.message}\n    at realFrame (file.js:1:1)`
  assert.equal(error.stack.includes(MARKERS.request), true)

  const { err, text } = writeThrough(error)
  assert.equal(err.message, 'Invalid URL')
  assert.equal((err.stack as string).includes('at realFrame'), true)
  assertNoMarker(text, ALL_HTTP_MARKERS)
})

test('an error with the code ERR_INVALID_URL that is not an HTTP client error keeps its message and its stack', () => {
  const error = Object.assign(new Error('Invalid URL: keep-this-text'), {
    code: 'ERR_INVALID_URL',
  })
  const { err } = writeThrough(error)
  assert.equal(err.code, 'ERR_INVALID_URL')
  assert.equal(err.message, 'Invalid URL: keep-this-text')
  assert.equal(err.stack, error.stack)
})
