import { test, afterEach, vi } from 'vitest'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  REQUIRED_ENV_NAMES,
  PRODUCTION_ONLY_ENV_NAMES,
  missingEnvNames,
  validateEnv,
  authUrlNotAnOrigin,
  authUrlNotHttpsInProduction,
} from '#shared/env/validate.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

const ENV_EXAMPLE = path.resolve(import.meta.dirname, '../../../../.env.example')

// A full environment: every required name set, one valid auth URL, SMS on twilio.
const startingEnv = (url: string | undefined, nodeEnv?: string): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {}
  for (const name of REQUIRED_ENV_NAMES) env[name] = 'x'
  for (const name of PRODUCTION_ONLY_ENV_NAMES) env[name] = 'x'
  env.SMS_PROVIDER = 'twilio'
  if (url === undefined) delete env.BETTER_AUTH_URL
  else env.BETTER_AUTH_URL = url
  if (nodeEnv === undefined) delete env.NODE_ENV
  else env.NODE_ENV = nodeEnv
  return env
}

// The exit stub records the code and throws, so a test reads what the process printed.
function runValidate(env: NodeJS.ProcessEnv): {
  exits: Array<number | undefined>
  lines: string[]
} {
  vi.restoreAllMocks()
  const lines: string[] = []
  const exits: Array<number | undefined> = []
  const capture = (...args: unknown[]) => {
    lines.push(args.map(String).join(' '))
  }
  vi.spyOn(console, 'error').mockImplementation(capture)
  vi.spyOn(console, 'log').mockImplementation(capture)
  vi.spyOn(console, 'warn').mockImplementation(capture)
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    exits.push(code)
    throw new Error('process.exit called')
  }) as never)
  try {
    validateEnv(env)
  } catch (err) {
    if (!(err instanceof Error) || err.message !== 'process.exit called') throw err
  }
  return { exits, lines }
}

function withProcessEnv(vars: Record<string, string | undefined>, fn: () => void): void {
  const saved = Object.keys(vars).map((name) => [name, process.env[name]] as const)
  const apply = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  for (const [name, value] of Object.entries(vars)) apply(name, value)
  try {
    fn()
  } finally {
    for (const [name, value] of saved) apply(name, value)
  }
}

function assertOneLineRefusal(value: string, nodeEnv: string): void {
  const label = `${nodeEnv} ${JSON.stringify(value)}`
  const { exits, lines } = runValidate(startingEnv(value, nodeEnv))
  assert.deepEqual(exits, [1], label)
  assert.equal(lines.length, 1, label)
  assert.match(lines[0]!, /BETTER_AUTH_URL/, label)
  assert.equal(lines[0]!.includes(value), false, `the value reached the output: ${label}`)
}

const ACCEPTED = [
  'http://localhost:5000',
  'https://api.example.com',
  'https://api.example.com/',
  'https://api.example.com:8443',
]

const ACCEPTED_MORE = [
  'https://API.Example.com',
  'http://[::1]:5000',
  'https://xn--bcher-kva.example',
  'https://api.example.com:443',
]

const CASE_4 = [
  'api.example.com',
  'ftp://api.example.com',
  'https://api.example.com/api',
  'https://api.example.com?x=1',
  'https://api.example.com#x',
  'https://user:pass@api.example.com',
  'https://api.exa mple.com',
]

const refusedFor = (host: string): string[] => [
  host,
  `ftp://${host}`,
  `https://${host}/zz-path`,
  `https://${host}?zz=1`,
  `https://${host}#zz`,
  `https://zz-user:zz-pass@${host}`,
  `https://zz-user@${host}`,
  `https://:zz-pass@${host}`,
  `https://${host}//`,
  `https://${host.replace('.', ' .')}`,
  `https://${host}/zz a`,
  `https://${host}:84 43`,
  `${host}:5000`,
  `//${host}`,
  'javascript:zz(1)',
  'file:///zz-dir',
]

const refusedByText = (host: string): string[] => [
  ` https://${host}`,
  `https://${host} `,
  `https://${host}?`,
  `https://${host}#`,
  `https://${host}/.`,
  `https://${host}/..`,
  `https://${host}\\`,
  `https:\\\\${host}`,
]

const INVISIBLE = ['\t', '\n', '\u00a0', '\u200b', '\u00ad', '\u0001', '\u001f']

const refusedByCharset = (host: string): string[] => [
  `HTTPS://${host}`,
  `HtTpS://${host}`,
  `HTTP://${host}`,
  ...INVISIBLE.flatMap((c) => [
    `https://${host.slice(0, 3)}${c}${host.slice(3)}`,
    `https://${host}${c}`,
  ]),
  `https://${host}:`,
  `https://${host}:123456`,
  `https://${host.replace('.', '%2E')}`,
  `https://${host}|zz`,
  `https://${host.replace('.', '_')}`,
]

const TEXT_RULE = /^https?:\/\/([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?\/?$/

const refusedByParseFor = (host: string): string[] => [
  `https://${host}:99999`,
  'https://[::1::]',
  'https://1.2.3.4.5',
]

const REFUSED_IN_BRACKETS = ['https://[::\t1]', 'http://[::1\n]:5000', 'https://[::g1]']

const refusedBySchemeFor = (host: string): string[] => [`ws://${host}`, `wss://${host}`]

const longPortFor = (host: string): string => `https://${host}:000443`

const plainHttpBrokenFor = (host: string): string[] => [
  `http://${host}/zz-path`,
  `http://${host}?zz=1`,
  `http://zz-user:zz-pass@${host}`,
  `http://${host} `,
]

const PLAIN_HTTP = ['http://api.example.com', 'http://localhost:5000']

// The pieces of a value that a refusal line must not print.
const piecesOf = (value: string): string[] =>
  value
    .split(/:\/\/|[:/?#@]/)
    .map((piece) => piece.trim())
    .filter((piece) => piece.length >= 3 && !/^https?$/i.test(piece))

test('BETTER_AUTH_URL is one of the required names', () => {
  assert.ok(REQUIRED_ENV_NAMES.includes('BETTER_AUTH_URL'))
})

test('a full environment without BETTER_AUTH_URL reports only it missing', () => {
  assert.deepEqual(missingEnvNames(startingEnv(undefined)), ['BETTER_AUTH_URL'])
  assert.deepEqual(missingEnvNames(startingEnv(undefined, 'production')), ['BETTER_AUTH_URL'])
})

test('a full environment with BETTER_AUTH_URL reports nothing missing', () => {
  assert.deepEqual(missingEnvNames(startingEnv('https://api.example.com')), [])
  assert.deepEqual(missingEnvNames(startingEnv('https://api.example.com', 'production')), [])
})

test('an empty BETTER_AUTH_URL counts as missing', () => {
  assert.deepEqual(missingEnvNames(startingEnv('')), ['BETTER_AUTH_URL'])
})

test('validateEnv exits 1 and lists BETTER_AUTH_URL among the missing names', () => {
  const env = startingEnv(undefined)
  delete env.DATABASE_URL
  const { exits, lines } = runValidate(env)
  assert.deepEqual(exits, [1])
  assert.equal(lines.length, 1)
  assert.match(lines[0]!, /missing[^\n]*BETTER_AUTH_URL/)
  assert.match(lines[0]!, /DATABASE_URL/)
})

test('validateEnv exits 1 for an empty BETTER_AUTH_URL and names it', () => {
  const { exits, lines } = runValidate(startingEnv(''))
  assert.deepEqual(exits, [1])
  assert.match(lines.join('\n'), /BETTER_AUTH_URL/)
})

test('validateEnv exits 1 for a BETTER_AUTH_URL of spaces and names it', () => {
  const { exits, lines } = runValidate(startingEnv('   '))
  assert.deepEqual(exits, [1])
  assert.match(lines.join('\n'), /BETTER_AUTH_URL/)
})

test('authUrlNotAnOrigin accepts the origins the rule allows', () => {
  for (const value of ACCEPTED) {
    assert.equal(authUrlNotAnOrigin({ BETTER_AUTH_URL: value }), false, value)
  }
})

test('authUrlNotAnOrigin accepts an upper-case host, an IPv6 host, an xn-- host and a stated default port', () => {
  for (const value of ACCEPTED_MORE) {
    assert.equal(authUrlNotAnOrigin({ BETTER_AUTH_URL: value }), false, value)
  }
})

test('authUrlNotAnOrigin gives the same verdict in production for an https origin', () => {
  for (const value of [...ACCEPTED, ...ACCEPTED_MORE].filter((v) => v.startsWith('https://'))) {
    assert.equal(
      authUrlNotAnOrigin({ BETTER_AUTH_URL: value, NODE_ENV: 'production' }),
      false,
      value
    )
  }
})

test('authUrlNotAnOrigin refuses a value that is not an origin', () => {
  for (const value of [...CASE_4, ...refusedFor('api.example.com')]) {
    assert.equal(authUrlNotAnOrigin({ BETTER_AUTH_URL: value }), true, value)
  }
})

test('authUrlNotAnOrigin refuses the same values in production', () => {
  for (const value of [...CASE_4, ...refusedFor('api.example.com')]) {
    assert.equal(
      authUrlNotAnOrigin({ BETTER_AUTH_URL: value, NODE_ENV: 'production' }),
      true,
      value
    )
  }
})

test('validateEnv starts on each accepted origin', () => {
  for (const value of [...ACCEPTED, ...ACCEPTED_MORE]) {
    const { exits, lines } = runValidate(startingEnv(value, 'development'))
    assert.deepEqual(exits, [], `${value}: ${lines.join(' | ')}`)
  }
})

test('authUrlNotHttpsInProduction refuses an http value in production', () => {
  for (const value of PLAIN_HTTP) {
    assert.equal(
      authUrlNotHttpsInProduction({ BETTER_AUTH_URL: value, NODE_ENV: 'production' }),
      true,
      value
    )
  }
})

test('authUrlNotHttpsInProduction accepts an http value in development', () => {
  for (const value of PLAIN_HTTP) {
    assert.equal(
      authUrlNotHttpsInProduction({ BETTER_AUTH_URL: value, NODE_ENV: 'development' }),
      false,
      value
    )
  }
})

test('authUrlNotHttpsInProduction applies to production only', () => {
  for (const nodeEnv of [undefined, 'test']) {
    assert.equal(
      authUrlNotHttpsInProduction({ BETTER_AUTH_URL: 'http://api.example.com', NODE_ENV: nodeEnv }),
      false,
      String(nodeEnv)
    )
  }
})

test('authUrlNotHttpsInProduction accepts an https value in production', () => {
  for (const value of ['https://api.example.com', 'https://api.example.com:8443']) {
    assert.equal(
      authUrlNotHttpsInProduction({ BETTER_AUTH_URL: value, NODE_ENV: 'production' }),
      false,
      value
    )
  }
})

test('validateEnv exits 1 for an http BETTER_AUTH_URL in production', () => {
  for (const value of PLAIN_HTTP) {
    const { exits } = runValidate(startingEnv(value, 'production'))
    assert.deepEqual(exits, [1], value)
  }
})

test('validateEnv starts on an http BETTER_AUTH_URL in development', () => {
  const { exits, lines } = runValidate(startingEnv('http://api.example.com', 'development'))
  assert.deepEqual(exits, [], lines.join(' | '))
})

test('validateEnv starts on an https BETTER_AUTH_URL in production', () => {
  for (const value of ['https://api.example.com', 'https://api.example.com/']) {
    const { exits, lines } = runValidate(startingEnv(value, 'production'))
    assert.deepEqual(exits, [], `${value}: ${lines.join(' | ')}`)
  }
})

test('a refusal for a value that is not an origin exits 1 with one line that names the variable', () => {
  for (const nodeEnv of ['development', 'production']) {
    for (const value of refusedFor('api.refused.test')) {
      const { exits, lines } = runValidate(startingEnv(value, nodeEnv))
      assert.deepEqual(exits, [1], `${nodeEnv} ${value}`)
      assert.equal(lines.length, 1, `${nodeEnv} ${value}`)
      assert.match(lines[0]!, /BETTER_AUTH_URL/, `${nodeEnv} ${value}`)
      assert.equal(lines[0]!.includes(value), false, `the value reached the output: ${value}`)
    }
  }
})

test('a refusal for an http value in production exits 1 with one line that names the variable', () => {
  for (const value of PLAIN_HTTP) {
    const { exits, lines } = runValidate(startingEnv(value, 'production'))
    assert.deepEqual(exits, [1], value)
    assert.equal(lines.length, 1, value)
    assert.match(lines[0]!, /BETTER_AUTH_URL/, value)
    assert.equal(lines[0]!.includes(value), false, `the value reached the output: ${value}`)
  }
})

test('a refusal never prints the user info of the value', () => {
  const { exits, lines } = runValidate(
    startingEnv('https://fixture-user:fixture-pass@api.refused.test', 'development')
  )
  assert.deepEqual(exits, [1])
  assert.match(lines.join('\n'), /BETTER_AUTH_URL/)
  assert.equal(lines.join('\n').includes('fixture-pass'), false, 'the password reached the output')
})

test('authUrlNotAnOrigin refuses a value by its text: spaces, ?, #, dot segments, backslashes', () => {
  for (const nodeEnv of [undefined, 'production']) {
    for (const value of refusedByText('api.example.com')) {
      assert.equal(authUrlNotAnOrigin({ BETTER_AUTH_URL: value, NODE_ENV: nodeEnv }), true, value)
    }
  }
})

test('a refusal for a value refused by its text exits 1 with one line that names the variable', () => {
  for (const nodeEnv of ['development', 'production']) {
    for (const value of refusedByText('api.refused.test')) {
      const { exits, lines } = runValidate(startingEnv(value, nodeEnv))
      assert.deepEqual(exits, [1], `${nodeEnv} ${JSON.stringify(value)}`)
      assert.equal(lines.length, 1, `${nodeEnv} ${JSON.stringify(value)}`)
      assert.match(lines[0]!, /BETTER_AUTH_URL/, JSON.stringify(value))
      assert.equal(lines[0]!.includes(value), false, `the value reached the output: ${value}`)
    }
  }
})

test('both checks are false for an unset or empty BETTER_AUTH_URL', () => {
  for (const nodeEnv of [undefined, 'development', 'production']) {
    for (const url of [undefined, '']) {
      const env = { BETTER_AUTH_URL: url, NODE_ENV: nodeEnv }
      assert.equal(authUrlNotAnOrigin(env), false, `${nodeEnv} ${JSON.stringify(url)}`)
      assert.equal(authUrlNotHttpsInProduction(env), false, `${nodeEnv} ${JSON.stringify(url)}`)
    }
  }
})

test('authUrlNotHttpsInProduction is false in production for a value that is not an http origin', () => {
  for (const value of ['ftp://api.example.com', 'api.example.com']) {
    assert.equal(
      authUrlNotHttpsInProduction({ BETTER_AUTH_URL: value, NODE_ENV: 'production' }),
      false,
      value
    )
  }
})

test('authUrlNotHttpsInProduction is false in production for a value rule 2 refuses', () => {
  const values = [
    ...CASE_4,
    ...refusedFor('api.example.com'),
    ...refusedByText('api.example.com'),
    ...refusedByCharset('api.example.com'),
    ...refusedByParseFor('api.example.com'),
    ...plainHttpBrokenFor('api.example.com'),
  ]
  for (const value of values) {
    assert.equal(
      authUrlNotHttpsInProduction({ BETTER_AUTH_URL: value, NODE_ENV: 'production' }),
      false,
      JSON.stringify(value)
    )
  }
})

test('authUrlNotHttpsInProduction compares NODE_ENV as production, in lower case', () => {
  assert.equal(
    authUrlNotHttpsInProduction({
      BETTER_AUTH_URL: 'http://api.example.com',
      NODE_ENV: 'Production',
    }),
    false
  )
})

test('validateEnv starts on an http BETTER_AUTH_URL when NODE_ENV is Production', () => {
  const { exits, lines } = runValidate(startingEnv('http://api.example.com', 'Production'))
  assert.deepEqual(exits, [], lines.join(' | '))
})

test('a value that breaks rule 2 and is http in production exits 1 with one line', () => {
  for (const value of plainHttpBrokenFor('api.refused.test')) {
    const { exits, lines } = runValidate(startingEnv(value, 'production'))
    assert.deepEqual(exits, [1], JSON.stringify(value))
    assert.equal(lines.length, 1, JSON.stringify(value))
    assert.match(lines[0]!, /BETTER_AUTH_URL/, JSON.stringify(value))
    assert.equal(lines[0]!.includes(value), false, `the value reached the output: ${value}`)
  }
})

test('authUrlNotAnOrigin refuses a scheme in upper case or mixed case, a control or invisible character, an empty or long port, a %-escape, | and _', () => {
  for (const nodeEnv of ['development', 'production']) {
    for (const value of refusedByCharset('api.example.com')) {
      assert.equal(
        authUrlNotAnOrigin({ BETTER_AUTH_URL: value, NODE_ENV: nodeEnv }),
        true,
        `${nodeEnv} ${JSON.stringify(value)}`
      )
    }
  }
})

test('a refusal for a character outside the list exits 1 with one line that names the variable', () => {
  for (const nodeEnv of ['development', 'production']) {
    for (const value of refusedByCharset('api.refused.test')) {
      const { exits, lines } = runValidate(startingEnv(value, nodeEnv))
      assert.deepEqual(exits, [1], `${nodeEnv} ${JSON.stringify(value)}`)
      assert.equal(lines.length, 1, `${nodeEnv} ${JSON.stringify(value)}`)
      assert.match(lines[0]!, /BETTER_AUTH_URL/, JSON.stringify(value))
      assert.equal(lines[0]!.includes(value), false, `the value reached the output: ${value}`)
    }
  }
})

test('a value that passes the text rule and fails only the parse is refused', () => {
  for (const value of refusedByParseFor('api.example.com')) {
    assert.match(value, TEXT_RULE, `${value} fails the text rule`)
    assert.equal(URL.canParse(value), false, `${value} parses`)
    for (const nodeEnv of ['development', 'production']) {
      assert.equal(authUrlNotAnOrigin({ BETTER_AUTH_URL: value, NODE_ENV: nodeEnv }), true, value)
    }
  }
})

test('a refusal for a value that passes the text rule and fails only the parse exits 1 with one line', () => {
  for (const nodeEnv of ['development', 'production']) {
    for (const value of refusedByParseFor('api.refused.test')) {
      const { exits, lines } = runValidate(startingEnv(value, nodeEnv))
      assert.deepEqual(exits, [1], `${nodeEnv} ${value}`)
      assert.equal(lines.length, 1, `${nodeEnv} ${value}`)
      assert.match(lines[0]!, /BETTER_AUTH_URL/, value)
      assert.equal(lines[0]!.includes(value), false, `the value reached the output: ${value}`)
    }
  }
})

test('authUrlNotAnOrigin accepts an upper-case host and a stated default port in production', () => {
  for (const value of ['https://API.Example.com', 'https://api.example.com:443']) {
    assert.equal(authUrlNotAnOrigin({ BETTER_AUTH_URL: value, NODE_ENV: 'production' }), false)
    assert.equal(
      authUrlNotHttpsInProduction({ BETTER_AUTH_URL: value, NODE_ENV: 'production' }),
      false
    )
  }
})

test('a refusal line of rule 2 holds no part of the value: not the host, the port or any piece', () => {
  const host = 'api.refused.test'
  const values = [
    ...refusedFor(host),
    ...refusedByText(host),
    ...refusedByCharset(host),
    ...refusedByParseFor(host),
    ...plainHttpBrokenFor(host),
    ...REFUSED_IN_BRACKETS,
    ...refusedBySchemeFor(host),
    longPortFor(host),
  ]
  for (const nodeEnv of ['development', 'production']) {
    for (const value of values) {
      const { lines } = runValidate(startingEnv(value, nodeEnv))
      for (const line of lines) {
        const label = `${nodeEnv} ${JSON.stringify(value)}`
        assert.equal(line.includes('refused.test'), false, `the host reached the output: ${label}`)
        for (const piece of piecesOf(value)) {
          assert.equal(
            line.includes(piece),
            false,
            `${JSON.stringify(piece)} reached the output: ${label}`
          )
        }
      }
    }
  }
})

test('a refusal line of rule 3 holds no part of the value: not the host, the port or any piece', () => {
  const host = 'api.refused.test'
  const values = [`http://${host}`, `http://${host}:5000`, `http://${host}/`, 'http://[::1]:5000']
  for (const value of values) {
    const { exits, lines } = runValidate(startingEnv(value, 'production'))
    assert.deepEqual(exits, [1], value)
    for (const line of lines) {
      assert.equal(line.includes('refused.test'), false, `the host reached the output: ${value}`)
      assert.equal(line.includes('5000'), false, `the port reached the output: ${value}`)
      for (const piece of piecesOf(value)) {
        assert.equal(
          line.includes(piece),
          false,
          `${JSON.stringify(piece)} reached the output: ${value}`
        )
      }
    }
  }
})

test('a tab, a line feed or a letter that is not a hex digit inside the brackets of an IPv6 host is refused', () => {
  for (const nodeEnv of ['development', 'production']) {
    for (const value of REFUSED_IN_BRACKETS) {
      assert.equal(authUrlNotAnOrigin({ BETTER_AUTH_URL: value, NODE_ENV: nodeEnv }), true, value)
      assertOneLineRefusal(value, nodeEnv)
    }
  }
})

test('a ws or wss scheme is refused', () => {
  for (const nodeEnv of ['development', 'production']) {
    for (const value of refusedBySchemeFor('api.example.com')) {
      assert.equal(authUrlNotAnOrigin({ BETTER_AUTH_URL: value, NODE_ENV: nodeEnv }), true, value)
    }
    for (const value of refusedBySchemeFor('api.refused.test')) assertOneLineRefusal(value, nodeEnv)
  }
})

test('a port of six digits is refused by the text although the parse accepts it', () => {
  const value = longPortFor('api.example.com')
  assert.equal(URL.canParse(value), true)
  assert.doesNotMatch(value, TEXT_RULE)
  for (const nodeEnv of ['development', 'production']) {
    assert.equal(authUrlNotAnOrigin({ BETTER_AUTH_URL: value, NODE_ENV: nodeEnv }), true, nodeEnv)
    assertOneLineRefusal(longPortFor('api.refused.test'), nodeEnv)
  }
})

test('a refusal line holds neither the host, the port, the path nor the user info of the value', () => {
  const values = ['https://api.refused.test:8443/zz-path', 'http://zz-user@api.refused.test:5000']
  const parts = ['api.refused.test', 'refused', '8443', '5000', 'zz-path', 'zz-user']
  for (const nodeEnv of ['development', 'production']) {
    for (const value of values) {
      const { exits, lines } = runValidate(startingEnv(value, nodeEnv))
      assert.deepEqual(exits, [1], `${nodeEnv} ${value}`)
      assert.equal(lines.length, 1, `${nodeEnv} ${value}`)
      for (const part of parts) {
        assert.equal(
          lines[0]!.includes(part),
          false,
          `${part} reached the output: ${nodeEnv} ${value}`
        )
      }
    }
  }
})

test('the checks read process.env when called without an argument', () => {
  withProcessEnv({ BETTER_AUTH_URL: 'api.example.com', NODE_ENV: 'development' }, () => {
    assert.equal(authUrlNotAnOrigin(), true)
  })
  withProcessEnv({ BETTER_AUTH_URL: 'https://api.example.com', NODE_ENV: 'development' }, () => {
    assert.equal(authUrlNotAnOrigin(), false)
  })
  withProcessEnv({ BETTER_AUTH_URL: 'http://api.example.com', NODE_ENV: 'production' }, () => {
    assert.equal(authUrlNotHttpsInProduction(), true)
  })
  withProcessEnv({ BETTER_AUTH_URL: 'http://api.example.com', NODE_ENV: 'development' }, () => {
    assert.equal(authUrlNotHttpsInProduction(), false)
  })
})

test('the checks do not change the environment they read', () => {
  const env = startingEnv('http://api.example.com/api', 'production')
  const before = JSON.stringify(env)
  authUrlNotAnOrigin(env)
  authUrlNotHttpsInProduction(env)
  assert.equal(JSON.stringify(env), before)
})

test('.env.example names every required variable at the start of a line', () => {
  const text = fs.readFileSync(ENV_EXAMPLE, 'utf8')
  const absent = REQUIRED_ENV_NAMES.filter((name) => !new RegExp(`^${name}=`, 'm').test(text))
  assert.deepEqual(absent, [])
})

test('.env.example names BETTER_AUTH_URL at the start of a line', () => {
  const text = fs.readFileSync(ENV_EXAMPLE, 'utf8')
  assert.match(text, /^BETTER_AUTH_URL=/m)
})

test('the BETTER_AUTH_URL value in .env.example is an origin', () => {
  const text = fs.readFileSync(ENV_EXAMPLE, 'utf8')
  const value = /^BETTER_AUTH_URL=([^\r\n]*)$/m.exec(text)?.[1]
  assert.notEqual(value, undefined)
  assert.equal(authUrlNotAnOrigin({ BETTER_AUTH_URL: value }), false, value)
})
