import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { stripTypeScriptTypes } from 'node:module'

const REPO = process.env.SCRIPT_GUARDS_ROOT
  ? path.resolve(process.env.SCRIPT_GUARDS_ROOT)
  : path.resolve(import.meta.dirname, '..', '..')

const DIRS = [
  path.join(REPO, 'api', 'scripts'),
  path.join(REPO, 'api', 'scripts', 'lib'),
  path.join(REPO, 'frontend', 'scripts'),
]

const REAL_EXCUSED = {
  'api/scripts/migrate.mjs': {
    kind: 'action',
    why:
      'applies migrations. An action, and one that must never be exercised ' +
      'speculatively - its self-test would be a migration run.',
  },
  'api/scripts/backup.mjs': {
    kind: 'action',
    why: 'shells out to pg_dump. What it produces is a file; what would be tested is ' + 'pg_dump.',
  },
  'api/scripts/preflight-test-db.ts': {
    kind: 'assertion',
    why:
      'asserts a precondition, and its one non-refusal branch delegates to ' +
      'migrate.mjs (already excused as an action) rather than writing anything ' +
      'itself - that the test database is reachable, is the LOCAL one rather ' +
      'than the production-shaped remote `test`, has an exchange schema, has ' +
      'users, and is migrated (auto-applying pending migrations ONLY when the ' +
      'target is loopback and named `test`; anywhere else it reports and refuses, ' +
      'same as a stale local cluster does). There is no detector to attack: every ' +
      'refusal branch fires on its own, and the thing it inspects is a live ' +
      'database rather than a tree that could be synthesised.',
  },
  'api/scripts/provision-test-db.ts': {
    kind: 'action',
    why:
      'rebuilds the `test` database from DEV. Every path that does anything ' +
      'WRITES - it drops every schema in the target - so there is no safe ' +
      "self-test, and the harness's required `pass` case could only be a dry run " +
      'against two reachable databases, which is environment-dependent. Its ' +
      'guards are refusals that fire before anything happens: an allowlist of ' +
      'target NAMES (test, and nothing else), a system_identifier comparison that ' +
      'survives a renamed URL, and dry-by-default with --commit the only way to ' +
      'write. All four were exercised by hand and each exits 1.',
  },
  'api/scripts/refresh-from-backup.mjs': {
    kind: 'action',
    why:
      'restores a database from an archive. Every path it has WRITES, so there is ' +
      'no safe self-test; its guards are refusals (allowlisted target names, a ' +
      'pg_restore --list check) which fire before anything happens.',
  },
  'api/scripts/seed-e2e-users.mjs': {
    kind: 'action',
    why:
      'creates the e2e fixtures, including an admin with a hardcoded password, ' +
      'so every path it has WRITES and there is no safe self-test. Its guard is ' +
      'a refusal that fires before anything happens: assertSafeDatabase in ' +
      'scripts/lib/safe-database.ts exits 1 unless DATABASE_URL names dev, test ' +
      'or test_<branch>, and it prints the database it resolved.',
  },
  'api/scripts/seed-e2e-order.mjs': {
    kind: 'action',
    why:
      'mints the disposable e2e purchase order consumed by the admin drawer-work ' +
      'spec. Every path WRITES, so no self-test; the same assertSafeDatabase ' +
      'refusal gates the target database before any statement runs.',
  },
  'api/scripts/reconcile-payments.ts': {
    kind: 'action',
    why:
      'the create-then-charge safety net. Report mode is read-only; --commit ' +
      'advances paid orders and cancels-and-refunds abandoned ones, which moves ' +
      'money - so its guards are the same conditional-from-Pending statements the ' +
      'webhook uses (a retry or a race is a polite no-op), and there is no ' +
      'detector to attack: every write path is exercised by ' +
      'payments/tests/sweeps.test.ts against real Postgres instead.',
  },

  'api/scripts/dump-schema.mjs': {
    kind: 'action',
    why: 'prints DDL. The output is the artifact.',
  },
  'api/scripts/dump-seed.mjs': {
    kind: 'action',
    why: 'prints seed SQL. The output is the artifact.',
  },

  'api/scripts/audit-nullability.mjs': {
    kind: 'assertion',
    why:
      'asks production which columns are 100% NULL. There is no parser to break - ' +
      'it refuses when the catalogue holds a table it cannot read, which is the ' +
      'only way it can be wrong.',
  },
  'api/scripts/audit-payments.mjs': {
    kind: 'assertion',
    why:
      'lists the Stripe intents production has no record of. Exits non-zero by ' +
      'design while that is outstanding.',
  },
  'api/scripts/verify-genesis-production.mjs': {
    kind: 'assertion',
    why:
      'builds genesis against a read-only production connection. Cannot be run ' + 'speculatively.',
  },

  'api/scripts/lib/self-test-harness.ts': {
    kind: 'library',
    why:
      'IS the self-test harness. Every --self-test this file executes is a run of ' +
      'it, and it refuses a suite with no `pass` case as well as no `fail` case.',
  },
  'api/scripts/lib/baseline.ts': {
    kind: 'library',
    why: 'has scripts/lib/tests/baseline.test.ts.',
  },
  'api/scripts/lib/feature-map.ts': {
    kind: 'library',
    why: 'has scripts/lib/tests/feature-map.test.ts.',
  },
  'api/scripts/lib/safe-database.ts': {
    kind: 'library',
    why: 'has scripts/lib/tests/safe-database.test.ts.',
  },
  'api/scripts/lib/layout.ts': {
    kind: 'library',
    why: 'has scripts/lib/tests/layout.test.ts.',
  },
  'api/scripts/lib/test-layers.ts': {
    kind: 'library',
    why: 'has scripts/lib/tests/test-layers.test.ts.',
  },
  'api/scripts/lib/schemas.ts': {
    kind: 'library',
    why: 'has scripts/lib/tests/schemas.test.ts.',
  },

  'api/scripts/audit-constraints.mjs': {
    kind: 'report',
    why:
      'compares constraints between schemas; carries a floor, and the floor firing ' +
      'is what proved it (see its own header). It is a report only in shape now - it ' +
      'carries four ACCEPTED maps pinned from both sides and EXITS NON-ZERO on an ' +
      'unaccepted finding or a stale accept, and it is a member of pnpm check.',
  },
  'api/scripts/audit-coverage.mjs': {
    kind: 'report',
    why:
      'every populated exchange column with nowhere to go. The subject is the ' +
      'database catalogue; a floor guards the walk.',
  },
  'api/scripts/audit-indexes.mjs': {
    kind: 'report',
    why:
      'reads pg_index on both sides. audit:query-paths is the code-walking half ' +
      'and that one has both a floor and a control.',
  },
  'api/scripts/audit-precision.mjs': {
    kind: 'report',
    why: 'casts source values into target types in the database. No parser.',
  },
  'api/scripts/audit-enum-domains.mjs': {
    kind: 'report',
    why:
      'compares text values against enum labels in the database. Exits non-zero by ' +
      'design while D39 is outstanding.',
  },
  'api/scripts/compare-databases.mjs': {
    kind: 'report',
    why:
      'refuses when it compared no tables, and when both URLs resolve to the same ' +
      'database - a comparison of something with itself always passes.',
  },
  'api/scripts/verify-genesis.mjs': {
    kind: 'assertion',
    why:
      'builds the whole schema into renamed schemas inside a rolled-back ' +
      'transaction. The build either succeeds or it does not.',
  },
  'api/scripts/verify-replay.mjs': {
    kind: 'report',
    why:
      'hands the real migrate.mjs a scratch database holding nothing but an ' +
      'empty exchange and lets it apply genesis and every migration after the ' +
      'baseline. The chain either applies or it does not, and the comparison ' +
      'against dev carries a relation floor and a migration-count floor so a ' +
      'broken walk or a replay that applied nothing fails rather than shrugs. ' +
      'Its guards are refusals that fire before anything happens: the scratch ' +
      'cluster must be loopback, the scratch name must start with uat_replay, ' +
      'and it must not be the database being compared against.',
  },
  'api/scripts/validate-wire.ts': {
    kind: 'report',
    why:
      'parses real responses through the contracts. It now carries a REGISTRATION ' +
      'floor and a PARSE floor - the quiet failure is a case that skips, and a ' +
      'skip is now printed and counted rather than folded into the match count.',
  },
}

const REAL_NOT_EXECUTED_HERE = {
  'api/scripts/audit-test-leaks.ts':
    'its --self-test writes a row inside a transaction it rolls back, and ' +
    'fingerprints every exchange table first. Correct, but this file must not ' +
    'issue a write on a gate run. Run `pnpm --filter @dorado/api ' +
    'audit:test-leaks:self-test` deliberately.',
}

// Self-tests that need a database. They are real self-tests and they pass, but
// only where DATABASE_URL names one: each imports the pool (which refuses to
// start without it) or opens its own connection. The default run does not
// execute them - it prints one `deferred` line each, so a gate with no database
// still has a lint:script-guards that means something. `--db-only` executes
// exactly these, and scripts/check.mjs runs that as `api:lint:script-guards:db`
// in the dev-db group. An entry whose script is gone, has no --self-test, or no
// longer reaches a database fails as STALE-DB.
const REAL_NEEDS_DATABASE = {
  'api/scripts/encrypt-payout-details.ts':
    'imports the pool at load, and the pool throws without DATABASE_URL before the ' +
    '--self-test branch is reached. The cases themselves only exercise refusals ' +
    '(key checks, mode flags) and open no connection.',
  'api/scripts/verify-backfill.mjs':
    'imports the pool at load. The --self-test is a pure comparison of planted ' +
    'differences; it exits before it reads or writes a row.',
  'api/scripts/audit-query-paths.mjs':
    'imports the pool at load, and its third case walks the real tree against the ' +
    'index and column catalogue of the database (reads only).',
  'api/scripts/audit-non-finite.mjs':
    'reads DATABASE_URL and runs one SELECT over a VALUES list to prove a NaN is seen.',
  'api/scripts/audit-plaintext-secrets.ts':
    'its third case scans the database catalogue for candidate columns (reads only), ' +
    'and the case before it points at an unreachable address on purpose.',
}

const EXCUSED = process.env.SCRIPT_GUARDS_EXCUSED
  ? JSON.parse(process.env.SCRIPT_GUARDS_EXCUSED)
  : REAL_EXCUSED
const NOT_EXECUTED_HERE = process.env.SCRIPT_GUARDS_DEFERRED
  ? JSON.parse(process.env.SCRIPT_GUARDS_DEFERRED)
  : REAL_NOT_EXECUTED_HERE
const NEEDS_DATABASE = process.env.SCRIPT_GUARDS_NEEDS_DATABASE
  ? JSON.parse(process.env.SCRIPT_GUARDS_NEEDS_DATABASE)
  : REAL_NEEDS_DATABASE
const DB_ONLY = process.argv.includes('--db-only')

// A lookup into one of the lists above: an entry exists only when the list holds
// it as its own key. A script named like an inherited property is not listed.
const listed = (list, key) => Object.hasOwn(list, key)

const TS = /\.(m|c)?ts$/
const isScript = (name) =>
  (name.endsWith('.mjs') || TS.test(name)) &&
  !name.endsWith('.d.ts') &&
  !/\.test\.(m|c)?[tj]s$/.test(name)

const listScripts = () => {
  const out = []
  for (const dir of DIRS) {
    if (!fs.existsSync(dir)) continue
    for (const name of fs.readdirSync(dir)) {
      if (!isScript(name)) continue
      out.push(path.join(dir, name))
    }
  }
  return out.sort()
}

const rel = (f) => path.relative(REPO, f).replace(/\\/g, '/')

const scripts = listScripts()

const SCRIPT_FLOOR = Number(process.env.SCRIPT_GUARDS_FLOOR ?? 50)
if (scripts.length < SCRIPT_FLOOR) {
  console.error(
    `lint:script-guards found ${scripts.length} script(s) across ${DIRS.length} ` +
      `directories, expected at least ${SCRIPT_FLOOR}. The walk is broken, not the ` +
      `tooling gone. A guard census that cannot see its subject must fail, not shrug.`
  )
  process.exit(1)
}

const hasFloor = (src) => /\b[A-Z][A-Z0-9_]*FLOOR[A-Z0-9_]*\b/.test(src)

if (process.argv.includes('--list')) {
  for (const f of scripts) {
    const src = fs.readFileSync(f, 'utf8')
    const has = /process\.argv[^\n]*--self-test|args\.(?:includes|has)\("--self-test"\)/.test(src)
    const ex = listed(EXCUSED, rel(f)) ? EXCUSED[rel(f)] : undefined
    const tag = has ? 'self-test' : ex ? `excused:${ex.kind}`.padEnd(9) : 'NOTHING  '
    console.log(`${tag}  ${rel(f)}${!has && ex ? (hasFloor(src) ? '  [floor]' : '') : ''}`)
  }
  process.exit(0)
}

if (process.argv.includes('--self-test')) {
  const { selfTest, tree } = await import('./lib/self-test-harness.ts')
  const Q = String.fromCharCode(34)
  const good = (name) =>
    `if (process.argv.includes(${Q}--self-test${Q})) {\n` +
    `  console.log(${Q}self-test ok: ${name}${Q});\n  process.exit(0);\n}\n` +
    `console.log(${Q}${name} ran${Q});\n`
  const base = (over = {}) => ({
    'api/scripts/alpha.mjs': good('alpha'),
    'api/scripts/beta.mjs': good('beta'),
    'api/scripts/delta.ts': `const n: number = 1;\n` + good('delta'),
    'frontend/scripts/gamma.mjs': good('gamma'),
    ...over,
  })
  const FLOOR = {
    SCRIPT_GUARDS_FLOOR: '3',
    SCRIPT_GUARDS_SUITE_FLOOR: '0',
    SCRIPT_GUARDS_EXCUSED: '{}',
    SCRIPT_GUARDS_DEFERRED: '{}',
    SCRIPT_GUARDS_NEEDS_DATABASE: '{}',
  }
  // A script whose --self-test needs a database. If it is ever executed it
  // fails, so a run that passes proves it was deferred rather than run.
  const needsDb = (selfTestExit) =>
    `const url = process.env.DATABASE_URL;\n` +
    `if (process.argv.includes(${Q}--self-test${Q})) {\n` +
    `  console.log(${Q}self-test ${selfTestExit === 0 ? 'ok' : 'FAILED'}: needsdb${Q});\n` +
    `  process.exit(${selfTestExit});\n}\n`
  const NEEDS = {
    SCRIPT_GUARDS_NEEDS_DATABASE: JSON.stringify({
      'api/scripts/needsdb.mjs': 'reads DATABASE_URL',
    }),
  }

  // The reason a NEEDS_DATABASE entry carries is a non-empty string. The finding
  // names the script and says "reason".
  const EMPTY_REASON = /^(?=[\s\S]*api\/scripts\/needsdb\.mjs)(?=[\s\S]*reason)/i
  const needsWith = (reason) => ({
    ...FLOOR,
    SCRIPT_GUARDS_NEEDS_DATABASE: JSON.stringify({ 'api/scripts/needsdb.mjs': reason }),
  })

  // Cases that look at a file the fixture script writes when its main path runs.
  // The harness reads an exit code and the output only, so these start the lint
  // themselves; a failure here is carried to the end of the run.
  const NO_FLAG = 'api/scripts/noflag.mjs'
  const MAIN_RAN = 'main-path-ran.marker'
  // It reads DATABASE_URL, so the only thing wrong with it as an entry in
  // NEEDS_DATABASE is the missing --self-test flag; and it exits 1 when it is
  // started with that variable empty, as these cases start it.
  const mainPath =
    `import fs from ${Q}node:fs${Q};\nimport path from ${Q}node:path${Q};\n` +
    `const url = process.env.DATABASE_URL;\n` +
    `fs.writeFileSync(path.join(process.env.SCRIPT_GUARDS_ROOT, ${Q}${MAIN_RAN}${Q}), ${Q}ran${Q});\n` +
    `if (!url) {\n  console.error(${Q}DATABASE_URL is not set${Q});\n  process.exit(1);\n}\n` +
    `console.log(${Q}main path ran${Q});\n`
  let directFailed = 0
  const direct = (name, { args = [], files, env, wants }) => {
    const dir = tree(files)
    const r = spawnSync(process.execPath, [import.meta.filename, ...args], {
      env: { ...process.env, ...env, SCRIPT_GUARDS_ROOT: dir },
      cwd: path.dirname(import.meta.filename),
      encoding: 'utf8',
      timeout: 120_000,
    })
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
    const problems = wants({
      code: r.status,
      out,
      ran: fs.existsSync(path.join(dir, MAIN_RAN)),
    })
    fs.rmSync(dir, { recursive: true, force: true })
    if (problems.length === 0) {
      console.log(`  ok   ${name}`)
      return
    }
    directFailed += 1
    console.error(`  FAIL ${name}`)
    for (const p of problems) console.error(`       ${p}`)
  }
  const staleAndNotRun = ({ code, out, ran }) => [
    ...(code === 0 ? ['expected a non-zero exit, got 0'] : []),
    ...(out.includes('STALE-DB') ? [] : ['the output does not name STALE-DB']),
    ...(out.includes('has no --self-test')
      ? []
      : ['the finding does not say the script has no --self-test']),
    ...(ran ? ['the main path of the listed script ran'] : []),
  ]
  const listedWithoutFlag = {
    files: base({ [NO_FLAG]: mainPath }),
    env: {
      ...FLOOR,
      DATABASE_URL: '',
      SCRIPT_GUARDS_NEEDS_DATABASE: JSON.stringify({ [NO_FLAG]: 'reads DATABASE_URL' }),
    },
    wants: staleAndNotRun,
  }
  direct(
    '--db-only does not start a listed script that has no --self-test flag, and names STALE-DB',
    {
      ...listedWithoutFlag,
      args: ['--db-only'],
    }
  )
  direct(
    'the default run does not start a listed script that has no --self-test flag, and names STALE-DB',
    listedWithoutFlag
  )
  // The lookup the lists go through, called on its own. An entry exists only
  // when the list holds the key as its own key, and a reason that is an empty
  // string is still an entry.
  const lookup = (name, want, list, key) => {
    const got = listed(list, key)
    if (got === want) {
      console.log(`  ok   ${name}`)
      return
    }
    directFailed += 1
    console.error(`  FAIL ${name}`)
    console.error(
      `       listed(${JSON.stringify(list)}, ${JSON.stringify(key)}) gave ${got}, wanted ${want}`
    )
  }
  for (const key of ['toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf']) {
    lookup(
      `the lookup does not list the inherited property ${key} of an empty list`,
      false,
      {},
      key
    )
  }
  lookup(
    'the lookup lists a key the list holds as its own key',
    true,
    { 'api/scripts/a.mjs': 'why' },
    'api/scripts/a.mjs'
  )
  lookup(
    'the lookup lists a key whose reason is an empty string',
    true,
    { 'api/scripts/a.mjs': '' },
    'api/scripts/a.mjs'
  )
  lookup(
    'the lookup lists a key whose reason is null',
    true,
    { 'api/scripts/a.mjs': null },
    'api/scripts/a.mjs'
  )
  lookup(
    'the lookup does not list a key the list does not hold',
    false,
    { 'api/scripts/a.mjs': 'why' },
    'api/scripts/b.mjs'
  )
  lookup(
    'the lookup lists an entry named like an inherited property when the list holds it as its own key',
    true,
    JSON.parse('{"toString": "x"}'),
    'toString'
  )
  process.on('exit', () => {
    if (directFailed) {
      console.error(
        `\nself-test FAILED: ${directFailed} case(s) that are checked in this process did not behave`
      )
      process.exitCode = 1
    }
  })
  await selfTest({
    script: import.meta.filename,
    cases: [
      {
        name: 'a clean set of self-verifying scripts passes',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: FLOOR,
        files: base(),
        expect: 'pass',
        mustPrint: 'either self-tested here or excused by name',
      },
      {
        name: 'a script that does not PARSE is caught (D118 - `diff` for ten commits)',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: FLOOR,
        files: base({
          'api/scripts/broken.mjs': 'const FEATURES = {\n  payments: { reads: [] },\n',
        }),
        expect: 'fail',
        mustPrint: 'PARSE',
      },
      {
        name: 'a TypeScript script that does not PARSE is caught (node --check cannot see it)',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: FLOOR,
        files: base({
          'api/scripts/broken.ts': 'export const F: Record<string, string> = {\n  a: "b",\n',
        }),
        expect: 'fail',
        mustPrint: 'PARSE',
      },
      {
        name: 'a broken .mts is caught too (frontend/ cannot use plain .ts)',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: FLOOR,
        files: base({ 'frontend/scripts/broken.mts': 'const y: = 2;\n' }),
        expect: 'fail',
        mustPrint: 'PARSE',
      },
      {
        name: 'a script with neither a self-test nor an excuse is caught',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: FLOOR,
        files: base({ 'api/scripts/naked.mjs': "console.log('I audit things');\n" }),
        expect: 'fail',
        mustPrint: 'NO-GUARD',
      },
      {
        name: "a report excused with no floor is caught (D5's floor half)",
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: {
          ...FLOOR,
          SCRIPT_GUARDS_EXCUSED: JSON.stringify({
            'api/scripts/counter.mjs': { kind: 'report', why: 'counts things' },
          }),
        },
        files: base({ 'api/scripts/counter.mjs': "console.log('counted 3 things');\n" }),
        expect: 'fail',
        mustPrint: 'NO-FLOOR',
      },
      {
        name: 'the same script WITH a floor is accepted',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: {
          ...FLOOR,
          SCRIPT_GUARDS_EXCUSED: JSON.stringify({
            'api/scripts/counter.mjs': { kind: 'report', why: 'counts things, and has a floor' },
          }),
        },
        files: base({
          'api/scripts/counter.mjs':
            'const THING_FLOOR = 2;\nconst n = 3;\nif (n < THING_FLOOR) process.exit(1);\n',
        }),
        expect: 'pass',
        mustPrint: 'either self-tested here or excused by name',
      },
      {
        name: 'a comment saying FLOOR does not count as having one',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: {
          ...FLOOR,
          SCRIPT_GUARDS_EXCUSED: JSON.stringify({
            'api/scripts/counter.mjs': { kind: 'report', why: 'counts things' },
          }),
        },
        files: base({
          'api/scripts/counter.mjs':
            "// THE FLOOR is discussed at length here.\nconsole.log('counted 3');\n",
        }),
        expect: 'fail',
        mustPrint: 'NO-FLOOR',
      },
      {
        name: 'an excuse claiming nothing to count, on a script with a floor, is caught',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: {
          ...FLOOR,
          SCRIPT_GUARDS_EXCUSED: JSON.stringify({
            'api/scripts/counter.mjs': { kind: 'action', why: 'does a thing' },
          }),
        },
        files: base({
          'api/scripts/counter.mjs':
            'const THING_FLOOR = 2;\nconst n = 3;\nif (n < THING_FLOOR) process.exit(1);\n',
        }),
        expect: 'fail',
        mustPrint: 'MISCLASSIFIED',
      },
      {
        name: 'an excuse that outlives its subject is caught - the pin works both ways',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: {
          ...FLOOR,
          SCRIPT_GUARDS_EXCUSED: JSON.stringify({
            'api/scripts/alpha.mjs': { kind: 'action', why: 'no detector' },
          }),
        },
        files: base(),
        expect: 'fail',
        mustPrint: 'STALE-EXCUSE',
      },
      {
        name: 'a self-test that FAILS is caught - having one is not evidence it passes',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: FLOOR,
        files: base({
          'api/scripts/liar.mjs': `if (process.argv.includes(${Q}--self-test${Q})) {\n  console.error(${Q}self-test FAILED${Q});\n  process.exit(1);\n}\n`,
        }),
        expect: 'fail',
        mustPrint: 'SELF-TEST',
      },
      {
        name: 'a script that IGNORES --self-test and exits 0 does not count as verified',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: FLOOR,
        files: base({
          'api/scripts/shrug.mjs': `const f = process.argv.includes(${Q}--self-test${Q});\nconsole.log(${Q}audited 3 things${Q});\n`,
        }),
        expect: 'fail',
        mustPrint: 'without saying it ran one',
      },
      {
        name: 'a hand-assembled `node --test` is caught (D115, the environmental rule)',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: FLOOR,
        files: base({
          'api/scripts/leaks.mjs':
            `import { spawn } from ${Q}node:child_process${Q};\n` +
            `if (process.argv.includes(${Q}--self-test${Q})) { console.log(${Q}self-test ok${Q}); process.exit(0); }\n` +
            `spawn(${Q}node${Q}, [${Q}--test${Q}], { env: { TZ: ${Q}UTC${Q} } });\n`,
        }),
        expect: 'fail',
        mustPrint: 'hand-assembled invocation',
      },
      {
        name: 'the suite-library control fires when nothing reads the invocation any more',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: { ...FLOOR, SCRIPT_GUARDS_SUITE_FLOOR: '2' },
        files: base(),
        expect: 'fail',
        mustPrint: 'has gone back to assembling its own',
      },
      {
        name: 'the census floor fires when the walk finds fewer scripts than exist',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: { ...FLOOR, SCRIPT_GUARDS_FLOOR: '999' },
        files: base(),
        expect: 'fail',
        mustPrint: 'A guard census that cannot see its subject',
      },
      {
        name: '--list prints one line per script, including an excused one that names a floor',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: {
          ...FLOOR,
          SCRIPT_GUARDS_EXCUSED: JSON.stringify({
            'api/scripts/counter.mjs': { kind: 'report', why: 'counts things, and has a floor' },
          }),
        },
        args: ['--list'],
        files: base({
          'api/scripts/counter.mjs':
            'const THING_FLOOR = 2;\nconst n = 3;\nif (n < THING_FLOOR) process.exit(1);\n',
        }),
        expect: 'pass',
        mustPrint:
          /^(?=[\s\S]*api\/scripts\/alpha\.mjs)(?=[\s\S]*api\/scripts\/beta\.mjs)(?=[\s\S]*api\/scripts\/delta\.ts)(?=[\s\S]*frontend\/scripts\/gamma\.mjs)(?=[\s\S]*excused:report\s+api\/scripts\/counter\.mjs\s+\[floor\])(?:[^\n]+\n){5}$/,
      },
      {
        name: 'a script named in NEEDS_DATABASE is deferred and printed, not run',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: { ...FLOOR, ...NEEDS },
        files: base({ 'api/scripts/needsdb.mjs': needsDb(1) }),
        expect: 'pass',
        mustPrint: 'deferred  api/scripts/needsdb.mjs',
      },
      {
        name: '--db-only runs the scripts named in NEEDS_DATABASE and no others',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: { ...FLOOR, ...NEEDS },
        args: ['--db-only'],
        files: base({
          'api/scripts/needsdb.mjs': needsDb(0),
          'api/scripts/liar.mjs': `if (process.argv.includes(${Q}--self-test${Q})) {\n  console.error(${Q}self-test FAILED${Q});\n  process.exit(1);\n}\n`,
        }),
        expect: 'pass',
        mustPrint: '1 --self-test(s) run',
      },
      {
        name: '--db-only fails when a script named in NEEDS_DATABASE fails its self-test',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: { ...FLOOR, ...NEEDS },
        args: ['--db-only'],
        files: base({ 'api/scripts/needsdb.mjs': needsDb(1) }),
        expect: 'fail',
        mustPrint: 'SELF-TEST',
      },
      {
        name: 'a NEEDS_DATABASE entry for a script that does not exist is caught',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: { ...FLOOR, ...NEEDS },
        files: base(),
        expect: 'fail',
        mustPrint: 'STALE-DB',
      },
      {
        name: 'a NEEDS_DATABASE entry for a script that no longer reaches a database is caught',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: {
          ...FLOOR,
          SCRIPT_GUARDS_NEEDS_DATABASE: JSON.stringify({
            'api/scripts/alpha.mjs': 'no longer true',
          }),
        },
        files: base(),
        expect: 'fail',
        mustPrint: 'STALE-DB',
      },
      {
        name: 'an empty reason in NEEDS_DATABASE is a finding, not a return to the default run',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: needsWith(''),
        files: base({ 'api/scripts/needsdb.mjs': needsDb(0) }),
        expect: 'fail',
        mustPrint: EMPTY_REASON,
      },
      {
        name: '--db-only reports an empty reason in NEEDS_DATABASE instead of running no script',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: needsWith(''),
        args: ['--db-only'],
        files: base({ 'api/scripts/needsdb.mjs': needsDb(0) }),
        expect: 'fail',
        mustPrint: EMPTY_REASON,
      },
      {
        name: 'a null reason in NEEDS_DATABASE is a finding',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: needsWith(null),
        files: base({ 'api/scripts/needsdb.mjs': needsDb(0) }),
        expect: 'fail',
        mustPrint: EMPTY_REASON,
      },
      {
        name: 'a reason in NEEDS_DATABASE that is not a string is a finding',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: needsWith(true),
        files: base({ 'api/scripts/needsdb.mjs': needsDb(0) }),
        expect: 'fail',
        mustPrint: EMPTY_REASON,
      },
      {
        name: 'NEEDS_DATABASE entries named like inherited properties are ordinary entries, stale when no such script exists',
        rootEnv: 'SCRIPT_GUARDS_ROOT',
        env: {
          ...FLOOR,
          SCRIPT_GUARDS_NEEDS_DATABASE: JSON.stringify({ toString: 'x', constructor: 'y' }),
        },
        files: base(),
        expect: 'fail',
        mustPrint: /^(?=[\s\S]*STALE-DB\s+toString)(?=[\s\S]*STALE-DB\s+constructor)/,
      },
    ],
  })
}

const problems = []
const note = (kind, file, detail) => problems.push({ kind, file: rel(file), detail })

const SELF_TEST_FLAG = /(?:includes|has)\(\s*["']--self-test["']\s*\)/
const REACHES_DATABASE = /from\s*["'](?:#pool|pg)["']|process\.env\.DATABASE_URL/
const MARKER = /self[- ]test/i

const finish = (okMessage) => {
  if (!problems.length) {
    console.log(okMessage)
    process.exit(0)
  }
  console.error(`\n${problems.length} problem(s):\n`)
  for (const p of problems) {
    console.error(`  ${p.kind.padEnd(12)} ${p.file}`)
    for (const line of p.detail.split('\n')) console.error(`               ${line}`)
    console.error('')
  }
  process.exit(1)
}

const runSelfTest = (f) => {
  const r = spawnSync(process.execPath, [f, '--self-test'], {
    cwd: path.dirname(f),
    encoding: 'utf8',
    timeout: 180_000,
  })
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
  if (r.status !== 0) {
    note('SELF-TEST', f, `--self-test exited ${r.status}\n${out.split('\n').slice(-14).join('\n')}`)
  } else if (!MARKER.test(out)) {
    note(
      'SELF-TEST',
      f,
      '--self-test exited 0 without saying it ran one. A script that ignores an ' +
        'unknown flag exits 0 too; the run must announce itself.'
    )
  }
}

// The pin works both ways, as for the other maps: an entry whose script is
// gone, lost its --self-test, or no longer reaches a database fails. Every
// entry also carries a reason, a non-empty string; an entry without one is a
// finding and stays listed, so its script is not run by the default run.
const checkNeedsDatabase = () => {
  for (const [key, reason] of Object.entries(NEEDS_DATABASE)) {
    if (typeof reason !== 'string' || reason.trim() === '') {
      note(
        'NO-REASON',
        path.join(REPO, key),
        'is listed in NEEDS_DATABASE with no reason. The reason is a non-empty string ' +
          'that says why its --self-test needs a database.'
      )
    }
    const f = scripts.find((s) => rel(s) === key)
    if (!f) {
      note('STALE-DB', path.join(REPO, key), 'is listed in NEEDS_DATABASE but does not exist')
      continue
    }
    const src = fs.readFileSync(f, 'utf8')
    if (!SELF_TEST_FLAG.test(src)) {
      note('STALE-DB', f, 'is listed in NEEDS_DATABASE but has no --self-test')
    } else if (!REACHES_DATABASE.test(src)) {
      note(
        'STALE-DB',
        f,
        'is listed in NEEDS_DATABASE but no longer imports the pool or reads DATABASE_URL. ' +
          'Delete its entry from NEEDS_DATABASE in scripts/lint-script-guards.mjs - its ' +
          '--self-test belongs in the default run.'
      )
    }
  }
}

if (DB_ONLY) {
  checkNeedsDatabase()
  let ranDb = 0
  for (const f of scripts) {
    if (!listed(NEEDS_DATABASE, rel(f))) continue
    // A listed script with no --self-test flag is STALE-DB (noted above), and
    // is not started: its main path is not a self-test.
    if (!SELF_TEST_FLAG.test(fs.readFileSync(f, 'utf8'))) continue
    runSelfTest(f)
    ranDb += 1
  }
  console.log(
    `--db-only: ${ranDb} --self-test(s) run, of ${Object.keys(NEEDS_DATABASE).length} ` +
      'script(s) listed in NEEDS_DATABASE'
  )
  finish('\nevery script that needs a database ran its --self-test, and it passed')
}

const parseFailure = (f) => {
  if (TS.test(f)) {
    try {
      stripTypeScriptTypes(fs.readFileSync(f, 'utf8'), { mode: 'strip' })
      return null
    } catch (err) {
      return String(err?.message ?? err)
        .split('\n')
        .slice(0, 3)
        .join(' ')
        .trim()
    }
  }
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' })
  return r.status === 0 ? null : (r.stderr || '').split('\n').slice(0, 3).join(' ').trim()
}

let parsed = 0
for (const f of scripts) {
  const why = parseFailure(f)
  if (why) note('PARSE', f, why)
  else parsed += 1
}

let viaLibrary = 0
for (const f of scripts) {
  const src = fs.readFileSync(f, 'utf8')
  const usesLibrary = /\bfrom\s*["'][^"']*lib\/suite-invocation\.(mjs|ts)["']/.test(src)
  if (usesLibrary) viaLibrary += 1
  const handRolled = /["']--test["']/.test(src) && /node:child_process/.test(src)
  if (handRolled && !usesLibrary) {
    note(
      'ENV',
      f,
      'spawns the node test runner with a hand-assembled invocation. ' +
        'audit:test-leaks did exactly this and ran the suite with NODE_ENV unset, ' +
        'leaving isTestRun() on one of its two legs, so the guard that keeps tests ' +
        'off the live mail, FedEx and Stripe clients ran on half its legs (D115). ' +
        'Import scripts/lib/suite-invocation.ts and read the invocation from ' +
        'package.json instead.'
    )
  }
}

const SUITE_LIBRARY_FLOOR = Number(process.env.SCRIPT_GUARDS_SUITE_FLOOR ?? 1)
if (viaLibrary < SUITE_LIBRARY_FLOOR) {
  note(
    'ENV',
    path.join(REPO, 'api/scripts/lib/suite-invocation.ts'),
    `only ${viaLibrary} script(s) read the suite invocation from package.json, ` +
      `expected at least ${SUITE_LIBRARY_FLOOR}. Either a script that runs the suite ` +
      `has gone back to assembling its own (D115), or the library has lost its callers.`
  )
}

const hasSelfTest = new Map()
for (const f of scripts) {
  const src = fs.readFileSync(f, 'utf8')
  hasSelfTest.set(rel(f), SELF_TEST_FLAG.test(src))
}

for (const f of scripts) {
  const key = rel(f)
  const has = hasSelfTest.get(key)
  const excused = listed(EXCUSED, key) ? EXCUSED[key] : undefined
  if (has && excused) {
    note(
      'STALE-EXCUSE',
      f,
      'is excused from having a --self-test AND has one. Delete its entry from ' +
        'EXCUSED in scripts/lint-script-guards.mjs - an exclusion that outlives its ' +
        'subject silently excuses the next one.'
    )
  }
  if (!has && excused && excused.kind === 'report' && !hasFloor(fs.readFileSync(f, 'utf8'))) {
    note(
      'NO-FLOOR',
      f,
      'is excused as a REPORT and names no floor. D135: an assertion that cannot ' +
        'see its subject FAILS; a report that cannot see its subject PRINTS A SMALLER ' +
        'NUMBER AND EXITS 0. Give it a constant whose name contains FLOOR, compared ' +
        'against what it actually walked, or change its kind if it counts nothing.'
    )
  }
  if (!has && excused && excused.kind !== 'report' && hasFloor(fs.readFileSync(f, 'utf8'))) {
    note(
      'MISCLASSIFIED',
      f,
      `is excused as "${excused.kind}" - nothing to count - and names a floor. ` +
        'Either the floor is vestigial or the script became a report. Change the ' +
        'kind to "report" in EXCUSED, which subjects it to the floor rule above.'
    )
  }
  if (!has && !excused) {
    note(
      'NO-GUARD',
      f,
      'has no --self-test and no entry in EXCUSED. Give it one (see ' +
        'scripts/lib/self-test-harness.ts - it spawns the whole script against a synthetic ' +
        'tree, so the WALK is in the blast radius, which is where three of the five ' +
        'rots lived), or excuse it with a reason that says why there is no detector ' +
        'to attack.'
    )
  }
}

for (const key of Object.keys(EXCUSED)) {
  if (!hasSelfTest.has(key))
    note('STALE-EXCUSE', path.join(REPO, key), 'is excused but does not exist')
}
for (const key of Object.keys(NOT_EXECUTED_HERE)) {
  if (!hasSelfTest.has(key)) {
    note('STALE-SKIP', path.join(REPO, key), 'is listed in NOT_EXECUTED_HERE but does not exist')
  } else if (!hasSelfTest.get(key)) {
    note(
      'STALE-SKIP',
      path.join(REPO, key),
      'is listed in NOT_EXECUTED_HERE but has no --self-test'
    )
  }
}

checkNeedsDatabase()

let ran = 0
const skipped = []
for (const f of scripts) {
  const key = rel(f)
  if (!hasSelfTest.get(key)) continue
  if (listed(NOT_EXECUTED_HERE, key) || listed(NEEDS_DATABASE, key)) {
    skipped.push(key)
    continue
  }
  runSelfTest(f)
  ran += 1
}

const byKind = {}
for (const e of Object.values(EXCUSED)) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1
const kinds = Object.entries(byKind)
  .sort()
  .map(([k, n]) => `${n} ${k}`)
  .join(', ')
console.log(
  `${scripts.length} script(s) under scripts/: ${parsed} parse, ${ran} --self-test(s) run, ` +
    `${skipped.length} deferred, ${Object.keys(EXCUSED).length} excused (${kinds}), ` +
    `${viaLibrary} reading the suite invocation from package.json`
)
for (const k of skipped) {
  const why = listed(NOT_EXECUTED_HERE, k)
    ? NOT_EXECUTED_HERE[k]
    : `needs a database; \`lint:script-guards -- --db-only\` runs it. ${NEEDS_DATABASE[k]}`
  console.log(`  deferred  ${k}\n            ${why}`)
}

finish(
  '\nevery script parses, every one is either self-tested here or excused by name, ' +
    'and every script excused as a REPORT carries a floor'
)
