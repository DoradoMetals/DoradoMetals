import { test, beforeEach, afterEach, vi } from 'vitest'
import assert from 'node:assert/strict'
import * as live from '#providers/moov/live.ts'
import { outbound, ProviderError } from '#shared/outbound.ts'

// `ask` is not exported, so these tests run it through `createTransfer`, the call
// that moves money. No network: the token call and the transfer call both
// answer from the stub.

beforeEach(() => {
  live.resetToken()
  vi.stubEnv('MOOV_PUBLIC_KEY', 'test-public-key')
  vi.stubEnv('MOOV_SECRET_KEY', 'test-secret-key')
  vi.stubEnv('MOOV_ACCOUNT_ID', 'acct_platform')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const transferRequest = {
  sourcePaymentMethodID: 'pm_wallet',
  destinationPaymentMethodID: 'pm_customer',
  amountCents: 125_00,
  description: 'PO-1234',
  idempotencyKey: 'transfer:test-row',
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

type Asked = { url: string; headers: Headers }

// The token call always answers. The transfer call answers as the test says.
function moovAnswers(transfer: () => Response | Promise<Response>): Asked[] {
  const asked: Asked[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/oauth2/token'))
      return json(200, { access_token: 'test-token', expires_in: 300 })
    asked.push({ url, headers: new Headers(init?.headers) })
    return await transfer()
  })
  return asked
}

const failsWith = (status: number | null) => (error: unknown) =>
  error instanceof ProviderError && error.provider_status === status

test('a 422 answer throws the typed error with status 422', async () => {
  moovAnswers(() => json(422, { error: 'the amount is not allowed' }))
  await assert.rejects(async () => await live.rails.createTransfer(transferRequest), failsWith(422))
})

test('a 503 answer throws the typed error with status 503', async () => {
  moovAnswers(() => json(503, { error: 'try again later' }))
  await assert.rejects(async () => await live.rails.createTransfer(transferRequest), failsWith(503))
})

test('a network failure throws the typed error with no status', async () => {
  moovAnswers(() => {
    throw new TypeError('fetch failed')
  })
  await assert.rejects(
    async () => await live.rails.createTransfer(transferRequest),
    failsWith(null)
  )
})

test('a transfer request carries its idempotency key in the header Moov reads', async () => {
  const asked = moovAnswers(() => json(200, { transferID: 'xfer_1', status: 'pending' }))

  await live.rails.createTransfer(transferRequest)

  assert.equal(asked.length, 1)
  assert.equal(asked[0]!.headers.get('X-Idempotency-Key'), 'transfer:test-row')
})

test('through the helper, a 200 answer is sent and carries the transfer', async () => {
  moovAnswers(() =>
    json(200, { transferID: 'xfer_1', status: 'pending', amount: { value: 125_00 } })
  )

  const result = await outbound('moov.createTransfer', () =>
    live.rails.createTransfer(transferRequest)
  )

  assert.equal(result.outcome, 'sent')
  assert.equal(result.outcome === 'sent' ? result.value.transferID : null, 'xfer_1')
})

test('through the helper, a 200 answer whose body does not parse is unknown', async () => {
  moovAnswers(() => new Response('{ this is not json', { status: 200 }))

  const result = await outbound('moov.createTransfer', () =>
    live.rails.createTransfer(transferRequest)
  )

  assert.equal(result.outcome, 'unknown')
})

test('through the helper, a network failure is unknown', async () => {
  moovAnswers(() => {
    throw new TypeError('fetch failed')
  })

  const result = await outbound('moov.createTransfer', () =>
    live.rails.createTransfer(transferRequest)
  )

  assert.equal(result.outcome, 'unknown')
})

test('through the helper, the status of the answer decides: a definite 4xx is refused, the rest are unknown', async () => {
  const expected: [number, 'refused' | 'unknown'][] = [
    [400, 'refused'],
    [401, 'refused'],
    [403, 'refused'],
    [404, 'refused'],
    [422, 'refused'],
    [408, 'unknown'],
    [409, 'unknown'],
    [429, 'unknown'],
    [500, 'unknown'],
    [503, 'unknown'],
  ]
  for (const [status, outcome] of expected) {
    moovAnswers(() => json(status, { error: 'answer of the test' }))
    live.resetToken()
    const result = await outbound('moov.createTransfer', () =>
      live.rails.createTransfer(transferRequest)
    )
    assert.equal(result.outcome, outcome, `status ${status}`)
  }
})

// The token call runs before every request. Each test starts with no cached
// token: `beforeEach` calls `live.resetToken()`, which live.ts already exports.

// The token call answers as the test says. Any other request is counted.
function tokenAnswers(token: () => Response | Promise<Response>): string[] {
  const requests: string[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = String(input)
    if (url.endsWith('/oauth2/token')) return await token()
    requests.push(url)
    return json(200, { transferID: 'xfer_1', status: 'pending' })
  })
  return requests
}

test('a refused token, a 401 answer, throws the typed error with status 401 and no transfer is requested', async () => {
  const requests = tokenAnswers(() => json(401, { error: 'invalid client' }))

  await assert.rejects(async () => await live.rails.createTransfer(transferRequest), failsWith(401))

  assert.deepEqual(requests, [], 'a transfer was requested with no token')
})

test('a token answer of 503 throws the typed error with status 503 and no transfer is requested', async () => {
  const requests = tokenAnswers(() => json(503, { error: 'try again later' }))

  await assert.rejects(async () => await live.rails.createTransfer(transferRequest), failsWith(503))

  assert.deepEqual(requests, [])
})

test('a network failure on the token call throws the typed error with no status and no transfer is requested', async () => {
  const requests = tokenAnswers(() => {
    throw new TypeError('fetch failed')
  })

  await assert.rejects(
    async () => await live.rails.createTransfer(transferRequest),
    failsWith(null)
  )

  assert.deepEqual(requests, [])
})

test('through the helper, a refused token is refused, and a token 503 or a network failure is unknown', async () => {
  const expected: [string, () => Response, 'refused' | 'unknown'][] = [
    ['401', () => json(401, { error: 'invalid client' }), 'refused'],
    ['503', () => json(503, { error: 'try again later' }), 'unknown'],
    [
      'a network failure',
      () => {
        throw new TypeError('fetch failed')
      },
      'unknown',
    ],
  ]
  for (const [what, token, outcome] of expected) {
    live.resetToken()
    tokenAnswers(token)
    const result = await outbound('moov.createTransfer', () =>
      live.rails.createTransfer(transferRequest)
    )
    assert.equal(result.outcome, outcome, `a token answer of ${what}`)
  }
})

test('the message of an error for a 422 answer holds the method, the path and the status, and no part of the body', async () => {
  moovAnswers(() => json(422, { error: 'MARKER_TEXT_8841 the amount is not allowed' }))

  await assert.rejects(
    async () => await live.rails.createTransfer(transferRequest),
    (error: unknown) => {
      assert.ok(error instanceof ProviderError)
      assert.ok(error.message.includes('POST'), error.message)
      assert.ok(error.message.includes('/transfers'), error.message)
      assert.ok(error.message.includes('422'), error.message)
      assert.ok(!error.message.includes('MARKER_TEXT_8841'), 'the message holds the body')
      return true
    }
  )
})

// The JSON parser quotes the first ten characters of a body it cannot read, so the
// marker is short and stands at the very start of the body.
test('the message of an error for a 200 answer that is not JSON holds no part of the body', async () => {
  moovAnswers(() => new Response('MK9915 { not json', { status: 200 }))

  await assert.rejects(
    async () => await live.rails.createTransfer(transferRequest),
    (error: unknown) => {
      assert.ok(error instanceof ProviderError)
      assert.ok(!error.message.includes('MK9915'), 'the message holds the body')
      return true
    }
  )
})
