import { test, afterEach, vi } from 'vitest'
import assert from 'node:assert/strict'
import { PRODUCTION_ONLY_ENV_NAMES, REQUIRED_ENV_NAMES, validateEnv } from '#shared/env/validate.ts'

// A fixture that is plainly not a secret. The length is what the tests vary.
const keyOf = (length: number): string =>
  'readback-fixture-key-'.padEnd(length, 'k').slice(0, length)

afterEach(() => {
  vi.restoreAllMocks()
})

const startingEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {}
  for (const name of REQUIRED_ENV_NAMES) env[name] = 'x'
  for (const name of PRODUCTION_ONLY_ENV_NAMES) env[name] = 'x'
  env.BETTER_AUTH_URL = 'https://api.example.com'
  env.NODE_ENV = 'production'
  env.SMS_PROVIDER = 'twilio'
  return env
}

// validateEnv ends the process on a refusal; the stub turns that into a throw
// so a test can read the verdict and everything the process printed.
function verdictOf(env: NodeJS.ProcessEnv): { refused: boolean; said: string } {
  const lines: string[] = []
  const capture = (...args: unknown[]) => {
    lines.push(args.map(String).join(' '))
  }
  vi.spyOn(console, 'error').mockImplementation(capture)
  vi.spyOn(console, 'log').mockImplementation(capture)
  vi.spyOn(console, 'warn').mockImplementation(capture)
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`exit ${code}`)
  }) as never)
  try {
    validateEnv(env)
    return { refused: false, said: lines.join('\n') }
  } catch (err) {
    if (err instanceof Error && /^exit 1$/.test(err.message)) {
      return { refused: true, said: lines.join('\n') }
    }
    throw err
  }
}

test('a READBACK_KEY of 31 characters refuses to start', () => {
  const env = startingEnv()
  env.READBACK_KEY = keyOf(31)

  const verdict = verdictOf(env)
  assert.equal(verdict.refused, true, 'a read-back key shorter than 32 characters was accepted')
  assert.match(verdict.said, /READBACK_KEY/)
})

test('a READBACK_KEY of one character refuses to start', () => {
  const env = startingEnv()
  env.READBACK_KEY = 'k'

  assert.equal(verdictOf(env).refused, true)
})

test('the refusal never prints the key itself', () => {
  const env = startingEnv()
  env.READBACK_KEY = 'zz-short-key-1'

  const verdict = verdictOf(env)
  assert.equal(verdict.refused, true)
  assert.equal(verdict.said.includes('zz-short-key-1'), false, 'the key reached the output')
})

test('a READBACK_KEY of exactly 32 characters starts', () => {
  const env = startingEnv()
  env.READBACK_KEY = keyOf(32)

  const verdict = verdictOf(env)
  assert.equal(verdict.refused, false, verdict.said)
})

test('a READBACK_KEY of 64 characters starts', () => {
  const env = startingEnv()
  env.READBACK_KEY = keyOf(64)

  const verdict = verdictOf(env)
  assert.equal(verdict.refused, false, verdict.said)
})

test('no READBACK_KEY starts', () => {
  const env = startingEnv()
  delete env.READBACK_KEY

  const verdict = verdictOf(env)
  assert.equal(verdict.refused, false, verdict.said)
})

test('an empty READBACK_KEY counts as not set and starts', () => {
  const env = startingEnv()
  env.READBACK_KEY = ''

  const verdict = verdictOf(env)
  assert.equal(verdict.refused, false, verdict.said)
})

test('a short READBACK_KEY refuses to start outside production too', () => {
  const env = startingEnv()
  delete env.NODE_ENV
  env.READBACK_KEY = keyOf(31)

  assert.equal(verdictOf(env).refused, true)
})
