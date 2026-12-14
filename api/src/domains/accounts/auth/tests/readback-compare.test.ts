import { test, vi } from 'vitest'
import assert from 'node:assert/strict'

import { markerForKey, mayReadBack } from '#accounts/auth/rules.ts'

// The read-back key and the marker are compared with timingSafeEqual, on two
// digests of the same length. The spy wraps the real function, so the answers
// are the real ones and the calls are on record.

const compared = vi.hoisted(() => ({ calls: [] as { left: Uint8Array; right: Uint8Array }[] }))

vi.mock('node:crypto', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:crypto')>()
  return {
    ...real,
    timingSafeEqual: (left: Uint8Array, right: Uint8Array): boolean => {
      compared.calls.push({ left, right })
      return real.timingSafeEqual(left, right)
    },
  }
})

const KEY = 'compare-fixture-key-0123456789-abcdefgh'
const ENV = { NODE_ENV: 'test', READBACK_KEY: KEY } as NodeJS.ProcessEnv

test('the key and the marker are compared with timingSafeEqual on equal-length digests', () => {
  compared.calls.length = 0

  const marker = markerForKey(KEY, ENV)
  assert.ok(marker, 'the right key earned no marker')
  assert.equal(compared.calls.length, 1, 'markerForKey did not compare through timingSafeEqual')

  assert.equal(mayReadBack(marker, ENV), true)
  assert.equal(compared.calls.length, 2, 'mayReadBack did not compare through timingSafeEqual')

  assert.equal(markerForKey('short', ENV), null)
  assert.equal(compared.calls.length, 3, 'a short offer was not compared through timingSafeEqual')

  for (const { left, right } of compared.calls) {
    assert.equal(left.length, right.length, 'the two compared values differ in length')
  }
})
