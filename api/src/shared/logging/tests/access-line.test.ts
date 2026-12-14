import { test, afterEach } from 'vitest'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Writable } from 'node:stream'
import pino from 'pino'
import { buildLogger } from '#shared/logging/logger.ts'
import { buildHttpLogger } from '#shared/logging/http.ts'

// One distinct string per place a request can hold a value.
const MARKERS = {
  query: 'MARK_QUERY_1',
  cookie: 'MARK_COOKIE_1',
  authorization: 'MARK_AUTHZ_1',
  error: 'MARK_ERROR_1',
}
const ALL_MARKERS = Object.values(MARKERS)

type Handler = (req: IncomingMessage, res: ServerResponse) => void
type Running = { port: number; lines: string[] }

const servers: http.Server[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
  }
})

// The real logger options, at level info, writing into the stream.
function loggedAt(stream: Writable): pino.Logger {
  const log = buildLogger(stream)
  log.level = 'info'
  return log
}

// A plain node server on the loopback address. Its handler runs behind the access
// middleware built from a logger at level info that writes into a stream.
async function listen(
  handler: Handler,
  loggerFor: (stream: Writable) => pino.Logger = loggedAt
): Promise<Running> {
  const lines: string[] = []
  const sink = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk))
      done()
    },
  })
  const middleware = buildHttpLogger(loggerFor(sink))
  const server = http.createServer((req, res) => middleware(req, res, () => handler(req, res)))
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { port: (server.address() as AddressInfo).port, lines }
}

function send(
  port: number,
  path: string,
  headers: Record<string, string> = {},
  method = 'GET'
): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: '127.0.0.1', port, path, method, headers, agent: false },
      (res) => {
        res.resume()
        res.on('end', () => resolve(res.statusCode ?? 0))
      }
    )
    request.on('error', reject)
    request.end()
  })
}

// The access line is written when the response finishes, which can be just after
// the client has read it.
async function oneLine(lines: string[]): Promise<string> {
  for (let waited = 0; lines.length === 0 && waited < 2000; waited += 10) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.equal(lines.length, 1, 'expected exactly one access line')
  return lines[0]!
}

function assertNoMarker(text: string) {
  for (const marker of ALL_MARKERS) {
    assert.equal(text.includes(marker), false, `${marker} reached the access line`)
  }
}

const requestHeaders = {
  Cookie: `session=${MARKERS.cookie}`,
  Authorization: `Bearer ${MARKERS.authorization}`,
}

test('a 200 access line holds method, path and status, and no request value', async () => {
  const { port, lines } = await listen((_req, res) => {
    res.statusCode = 200
    res.end('ok')
  })
  assert.equal(await send(port, `/a/b?key=${MARKERS.query}`, requestHeaders), 200)
  const text = await oneLine(lines)
  const line = JSON.parse(text)
  assert.equal(line.level, 30)
  assert.deepEqual(line.req, { method: 'GET', url: '/a/b' })
  assert.deepEqual(line.res, { status: 200 })
  assert.equal(typeof line.msg, 'string')
  assert.equal(line.msg.includes('/a/b'), true)
  assertNoMarker(text)
})

test('a 404 access line is written at level warn with its status', async () => {
  const { port, lines } = await listen((_req, res) => {
    res.statusCode = 404
    res.end()
  })
  assert.equal(await send(port, `/missing?key=${MARKERS.query}`, requestHeaders), 404)
  const text = await oneLine(lines)
  const line = JSON.parse(text)
  assert.equal(line.level, 40)
  assert.deepEqual(line.req, { method: 'GET', url: '/missing' })
  assert.deepEqual(line.res, { status: 404 })
  assertNoMarker(text)
})

test('a 500 access line is written at level error with err holding type, message and stack', async () => {
  const { port, lines } = await listen((_req, res) => {
    const failure = Object.assign(new Error('the handler failed'), {
      config: { auth: { password: MARKERS.error } },
    })
    ;(res as ServerResponse & { err?: unknown }).err = failure
    res.statusCode = 500
    res.end()
  })
  assert.equal(await send(port, `/a/b?key=${MARKERS.query}`, requestHeaders), 500)
  const text = await oneLine(lines)
  const line = JSON.parse(text)
  assert.equal(line.level, 50)
  assert.deepEqual(line.req, { method: 'GET', url: '/a/b' })
  assert.deepEqual(line.res, { status: 500 })
  assert.equal(line.err.type, 'Error')
  assert.equal(line.err.message, 'the handler failed')
  assert.equal(typeof line.err.stack, 'string')
  assert.deepEqual(Object.keys(line.err).sort(), ['message', 'stack', 'type'])
  assertNoMarker(text)
})

test('a conversation key in the path is written by its kind in req.url and in msg', async () => {
  const { port, lines } = await listen((_req, res) => {
    res.statusCode = 204
    res.end()
  })
  assert.equal(await send(port, '/api/inbox/phone:+15550100/read', {}, 'PATCH'), 204)
  const text = await oneLine(lines)
  const line = JSON.parse(text)
  assert.equal(line.req.method, 'PATCH')
  assert.equal(line.req.url, '/api/inbox/phone:*/read')
  assert.equal(line.msg.includes('phone:*'), true)
  assert.equal(text.includes('15550100'), false)
})

test('a request error is written with the named keys through a logger that has no err serializer', async () => {
  const { port, lines } = await listen(
    (_req, res) => {
      const failure = Object.assign(new Error('the handler failed'), {
        config: { auth: { password: MARKERS.error } },
      })
      ;(res as ServerResponse & { err?: unknown }).err = failure
      res.statusCode = 500
      res.end()
    },
    (stream) => pino({ level: 'info' }, stream)
  )
  assert.equal(await send(port, `/a/b?key=${MARKERS.query}`, requestHeaders), 500)
  const text = await oneLine(lines)
  const line = JSON.parse(text)
  assert.equal(line.level, 50)
  assert.equal(line.err.type, 'Error')
  assert.equal(line.err.message, 'the handler failed')
  assert.deepEqual(Object.keys(line.err).sort(), ['message', 'stack', 'type'])
  assertNoMarker(text)
})

test('a conversation key written with percent-encoded letters is written by its kind', async () => {
  const { port, lines } = await listen((_req, res) => {
    res.statusCode = 204
    res.end()
  })
  assert.equal(await send(port, '/api/inbox/%70hone%3A%2B15550100/read', {}, 'PATCH'), 204)
  const text = await oneLine(lines)
  const line = JSON.parse(text)
  assert.equal(line.req.url, '/api/inbox/phone:*/read')
  assert.equal(line.msg.includes('phone:*'), true)
  assert.equal(text.includes('15550100'), false)
})
