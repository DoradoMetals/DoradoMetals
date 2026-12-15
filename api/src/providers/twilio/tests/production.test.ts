import { test, afterEach, vi } from 'vitest'
import assert from 'node:assert/strict'

import * as sms from '#providers/twilio/index.ts'
import * as fake from '#providers/twilio/fake.ts'
import { PRODUCTION_ONLY_ENV_NAMES, REQUIRED_ENV_NAMES, validateEnv } from '#shared/env/validate.ts'

const KEYS = [
  'SMS_PROVIDER',
  'NODE_ENV',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_FROM_NUMBER',
] as const

const saved = new Map<string, string | undefined>()
const set = (name: string, value: string | undefined) => {
  if (!saved.has(name)) saved.set(name, process.env[name])
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

afterEach(() => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  saved.clear()
  fake.reset()
  vi.restoreAllMocks()
})

const REFUSAL = /refusing to use the sms fake in production/i

test('a production process with no SMS_PROVIDER refuses to send through the fake', async () => {
  for (const key of KEYS) set(key, undefined)
  set('NODE_ENV', 'production')

  await assert.rejects(async () => sms.send('+15125550199', 'code 654321'), REFUSAL)
  assert.equal(fake.lastCodeTo('+15125550199'), null, 'the fake recorded a send in production')
})

test('the refusal names the setting that fixes it', async () => {
  for (const key of KEYS) set(key, undefined)
  set('NODE_ENV', 'production')

  await assert.rejects(async () => sms.send('+15125550199', 'code 654321'), /SMS_PROVIDER=twilio/)
})

test('a production process with SMS_PROVIDER=fake refuses to send through the fake', async () => {
  for (const key of KEYS) set(key, undefined)
  set('NODE_ENV', 'production')
  set('SMS_PROVIDER', 'fake')

  await assert.rejects(async () => sms.send('+15125550199', 'code 654321'), REFUSAL)
})

test('a production process with an unknown SMS_PROVIDER refuses rather than fall back to the fake', async () => {
  for (const key of KEYS) set(key, undefined)
  set('NODE_ENV', 'production')
  set('SMS_PROVIDER', 'carrier-pigeon')

  await assert.rejects(async () => sms.send('+15125550199', 'code 654321'), REFUSAL)
})

test('every adapter call refuses in production while the fake is selected', async () => {
  for (const key of KEYS) set(key, undefined)
  set('NODE_ENV', 'production')

  await assert.rejects(async () => sms.fetchMedia('https://example.test/m.png'), REFUSAL)
  await assert.rejects(
    async () => sms.verifySignature('https://example.test/x', {}, 'sig'),
    REFUSAL
  )
})

test('a production process with SMS_PROVIDER=twilio reaches the real adapter, not the refusal', async () => {
  for (const key of KEYS) set(key, undefined)
  set('NODE_ENV', 'production')
  set('SMS_PROVIDER', 'twilio')

  await assert.rejects(
    async () => sms.send('+15125550199', 'code 654321'),
    (err: unknown) => {
      assert.ok(err instanceof Error)
      assert.match(err.message, /TWILIO_ACCOUNT_SID/)
      assert.doesNotMatch(err.message, REFUSAL)
      return true
    }
  )
})

test('a development process with no SMS_PROVIDER still gets the fake', async () => {
  for (const key of KEYS) set(key, undefined)
  set('NODE_ENV', 'development')

  assert.equal(sms.isFake(), true)
  await sms.send('+15125550199', 'code 654321')
  assert.equal(fake.lastCodeTo('+15125550199'), '654321')
})

test('a test run with no SMS_PROVIDER still gets the fake', async () => {
  for (const key of KEYS) set(key, undefined)
  set('NODE_ENV', 'test')

  await sms.send('+15125550199', 'code 123456')
  assert.equal(fake.lastCodeTo('+15125550199'), '123456')
})

const startingEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {}
  for (const name of REQUIRED_ENV_NAMES) env[name] = 'x'
  for (const name of PRODUCTION_ONLY_ENV_NAMES) env[name] = 'x'
  env.BETTER_AUTH_URL = 'https://api.example.com'
  return env
}

// validateEnv ends the process on a refusal; the stub turns that into a throw
// so a test can read the verdict and the line it printed.
function verdictOf(env: NodeJS.ProcessEnv): { refused: boolean; said: string } {
  const lines: string[] = []
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(' '))
  })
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

test('validateEnv refuses a production process with no SMS_PROVIDER', () => {
  const env = startingEnv()
  env.NODE_ENV = 'production'
  delete env.SMS_PROVIDER

  const verdict = verdictOf(env)
  assert.equal(
    verdict.refused,
    true,
    'a production process with no SMS_PROVIDER was allowed to start'
  )
  assert.match(verdict.said, /SMS_PROVIDER/)
})

test('validateEnv refuses a production process whose SMS_PROVIDER is the fake', () => {
  const env = startingEnv()
  env.NODE_ENV = 'production'
  env.SMS_PROVIDER = 'fake'

  const verdict = verdictOf(env)
  assert.equal(verdict.refused, true, 'a production process on the SMS fake was allowed to start')
  assert.match(verdict.said, /SMS_PROVIDER/)
})

test('validateEnv refuses a production process whose SMS_PROVIDER is empty', () => {
  const env = startingEnv()
  env.NODE_ENV = 'production'
  env.SMS_PROVIDER = ''

  assert.equal(verdictOf(env).refused, true)
})

test('validateEnv lets a production process start when SMS_PROVIDER is twilio', () => {
  const env = startingEnv()
  env.NODE_ENV = 'production'
  env.SMS_PROVIDER = 'twilio'

  const verdict = verdictOf(env)
  assert.equal(verdict.refused, false, verdict.said)
})

test('validateEnv lets a non-production process start with no SMS_PROVIDER', () => {
  const env = startingEnv()
  env.NODE_ENV = 'development'
  delete env.SMS_PROVIDER

  const verdict = verdictOf(env)
  assert.equal(verdict.refused, false, verdict.said)
})

test('validateEnv lets a non-production process start on the SMS fake', () => {
  const env = startingEnv()
  delete env.NODE_ENV
  env.SMS_PROVIDER = 'fake'

  const verdict = verdictOf(env)
  assert.equal(verdict.refused, false, verdict.said)
})
