import { test } from 'vitest'
import assert from 'node:assert/strict'
import { outbound, ProviderError } from '#shared/outbound.ts'
import { logger } from '#shared/logging/logger.ts'

// The helper stands beside `attempt`. It runs one outbound call and answers
// with one of three outcomes:
//   sent     the provider answered
//   refused  the provider gave a definite 4xx, other than 408, 409 and 429
//   unknown  anything else: the provider may already hold the request

const refusedBy = (status: number) => new ProviderError(`provider refused: ${status}`, status)

function captureLogs(): { calls: unknown[][]; restore: () => void } {
  const error = logger.error.bind(logger)
  const warn = logger.warn.bind(logger)
  const calls: unknown[][] = []
  const take = ((...args: unknown[]) => {
    calls.push(args)
  }) as unknown as typeof logger.error
  logger.error = take
  logger.warn = take
  return {
    calls,
    restore: () => {
      logger.error = error
      logger.warn = warn
    },
  }
}

test('a call that answers is sent, and carries the answer', async () => {
  const result = await outbound('send transfer', async () => 42)
  assert.equal(result.outcome, 'sent')
  assert.equal(result.outcome === 'sent' ? result.value : null, 42)
})

test('a definite 4xx other than 408, 409 and 429 is refused, and carries the error', async () => {
  for (const status of [400, 401, 403, 404, 422]) {
    const thrown = refusedBy(status)
    const result = await outbound('send transfer', async () => {
      throw thrown
    })
    assert.equal(result.outcome, 'refused', `status ${status}`)
    assert.equal(result.outcome === 'refused' ? result.error : null, thrown, `status ${status}`)
  }
})

test('a 408, a 409 and a 429 are unknown, because the provider may already hold the request', async () => {
  for (const status of [408, 409, 429]) {
    const thrown = refusedBy(status)
    const result = await outbound('send transfer', async () => {
      throw thrown
    })
    assert.equal(result.outcome, 'unknown', `status ${status}`)
    assert.equal(result.outcome === 'unknown' ? result.error : null, thrown, `status ${status}`)
  }
})

test('a 5xx is unknown', async () => {
  for (const status of [500, 502, 503, 504]) {
    const result = await outbound('send transfer', async () => {
      throw refusedBy(status)
    })
    assert.equal(result.outcome, 'unknown', `status ${status}`)
  }
})

test('an error with no status is unknown, whether it is a provider error or any other throw', async () => {
  const thrown: unknown[] = [
    new ProviderError('network failure', null),
    new Error('socket hang up'),
    new TypeError('fetch failed'),
    'a thrown string',
  ]
  for (const one of thrown) {
    const result = await outbound('send transfer', async () => {
      throw one
    })
    assert.equal(result.outcome, 'unknown', String(one))
    assert.equal(result.outcome === 'unknown' ? result.error : null, one, String(one))
  }
})

test('a provider error names its field provider_status, with the status it was made with and null for a network failure', () => {
  assert.equal(new ProviderError('refused', 422).provider_status, 422)
  assert.equal(new ProviderError('network failure', null).provider_status, null)
  assert.ok(new ProviderError('refused', 422) instanceof Error)
})

test('a provider error does not carry the provider status as a status of its own', () => {
  // Express and the error handler read `status` and `statusCode` as the status
  // of the answer. The provider's status is not ours.
  const error = new ProviderError('refused', 422) as unknown as Record<string, unknown>
  assert.equal(error.status, undefined)
  assert.equal(error.statusCode, undefined)
})

test('the call is made once, and a failure is never retried', async () => {
  let calls = 0
  await outbound('send transfer', async () => {
    calls += 1
    throw refusedBy(503)
  })
  assert.equal(calls, 1)
})

test('a refused call and an unknown call are each logged once, naming what failed', async () => {
  for (const status of [422, 503]) {
    const { calls, restore } = captureLogs()
    try {
      await outbound('send transfer', async () => {
        throw refusedBy(status)
      })
      assert.equal(calls.length, 1, `status ${status}: expected exactly one log call`)
      assert.ok(
        JSON.stringify(calls[0]).includes('send transfer'),
        `status ${status}: the log did not name what failed`
      )
    } finally {
      restore()
    }
  }
})

test('a call that answers logs nothing', async () => {
  const { calls, restore } = captureLogs()
  try {
    await outbound('send transfer', async () => 'ok')
    assert.equal(calls.length, 0)
  } finally {
    restore()
  }
})
