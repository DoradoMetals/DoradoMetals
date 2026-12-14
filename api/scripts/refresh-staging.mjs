import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

const API_DIR = path.join(import.meta.dirname, '..')
// This file is <repository>/api/scripts/refresh-staging.mjs, so the work tree
// root is two levels up. No git or network call is needed to find it.
const WORK_TREE_ROOT = path.resolve(import.meta.dirname, '../..')

const scrub = (s) =>
  String(s).replace(/postgres(?:ql)?:\/\/[^\s'"\\]+/gi, 'postgres://***SCRUBBED***')

const ts = () => new Date().toISOString()
const log = (msg) => console.log(`[${ts()}] ${scrub(String(msg))}`)
const die = (msg) => {
  console.error(`[${ts()}] ${scrub(String(msg))}`)
  process.exit(1)
}

const hostPort = (u) => `${u.hostname.toLowerCase().replace(/^\[|\]$/g, '')}:${u.port || '5432'}`

// CI is exactly GITHUB_ACTIONS=true. The value is read when a call is made, so a
// caller that sets it before the call is seen.
const inCi = () => process.env.GITHUB_ACTIONS === 'true'

// The text a log line holds for a database endpoint: host:port outside CI. In CI
// it holds neither, because the log of a public repository is read by people who
// hold no address of ours.
function describeEndpoint(url) {
  return inCi() ? 'withheld in CI' : hostPort(url)
}
const dbNameOf = (u) => decodeURIComponent(u.pathname.replace(/^\//, ''))
const withDb = (u, name) => {
  const next = new URL(u.toString())
  next.pathname = `/${name}`
  return next.toString()
}

const SCOPED_NAMES = new Set(['staging', 'staging_next', 'staging_prev', 'test_ci'])
const assertScoped = (name) => {
  if (!SCOPED_NAMES.has(name)) {
    die(
      `internal error: refusing to touch a database named "${name}" - not staging/staging_next/staging_prev/test_ci`
    )
  }
}

// A path as the operating system would resolve it, when the file at the end
// (and the directories above it) may not exist yet. Each existing component is
// followed through symbolic links, a link whose target is missing is followed
// with readlink, and `..` is applied to the path reached so far, not to the
// text. What follows the first missing component is joined on as written.
function resolveAllowingMissing(p) {
  const absolute = path.isAbsolute(p) ? p : `${process.cwd()}${path.sep}${p}`
  const pending = absolute
    .split(path.sep)
    .filter((s) => s !== '' && s !== '.')
    .reverse()
  let cur = path.sep
  let links = 0
  while (pending.length) {
    const seg = pending.pop()
    if (seg === '..') {
      cur = path.dirname(cur)
      continue
    }
    const next = path.join(cur, seg)
    let st
    try {
      st = fs.lstatSync(next)
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') {
        cur = next
        continue
      }
      throw e
    }
    if (st.isSymbolicLink()) {
      if (++links > 40) throw new Error(`too many symbolic links while resolving ${p}`)
      const target = fs.readlinkSync(next)
      if (path.isAbsolute(target)) cur = path.sep
      pending.push(
        ...target
          .split(path.sep)
          .filter((s) => s !== '' && s !== '.')
          .reverse()
      )
      continue
    }
    cur = next
  }
  return cur
}

// Throws when the path --dump-out names resolves to the work tree root or to
// anything inside it. The compare is on complete path components: a sibling whose
// name starts like the root's ("wt-other" beside "wt") is outside.
function assertDumpOutOutsideWorkTree(dumpOut, workTreeRoot) {
  const root = resolveAllowingMissing(workTreeRoot)
  const resolved = resolveAllowingMissing(dumpOut)
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep
  if (resolved === root || resolved.startsWith(rootWithSep)) {
    throw new Error(
      `refusing --dump-out ${dumpOut}: it resolves to ${resolved}, inside the git work tree ${root}. ` +
        'A production dump is never written where git can see it. Name a path outside the ' +
        'work tree, for example one under the runner temp directory.'
    )
  }
}

// The child processes that run now, and the exit code a signal asked for
// (null while no signal has come). Once a signal has come no later step starts.
const running = new Set()
let stopping = null
const never = () => new Promise(() => {})

// A SIGINT or a SIGTERM ends the run: the running children get SIGTERM, then
// SIGKILL when they are still there after five seconds, and the process exits
// with 130 or 143. The 'exit' listeners then remove what the script made. A
// second signal ends the process at once.
async function endRun(code) {
  if (stopping !== null) {
    for (const child of running) child.kill('SIGKILL')
    process.exit(code)
  }
  stopping = code
  const children = [...running]
  for (const child of children) child.kill('SIGTERM')
  const closed = Promise.all(
    children.map(
      (child) =>
        new Promise((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) resolve()
          else child.once('close', resolve)
        })
    )
  )
  const patience = new Promise((resolve) => setTimeout(resolve, 5000))
  await Promise.race([closed, patience])
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  process.exit(code)
}
const onSigint = () => void endRun(130)
const onSigterm = () => void endRun(143)

// Listens for SIGINT and SIGTERM until the function it returns is called. Calls
// nest: the listeners are taken off when the last holder lets go.
let holders = 0
function holdSignals() {
  if (holders++ === 0) {
    process.on('SIGINT', onSigint)
    process.on('SIGTERM', onSigterm)
  }
  let released = false
  return () => {
    if (released) return
    released = true
    if (--holders === 0) {
      process.removeListener('SIGINT', onSigint)
      process.removeListener('SIGTERM', onSigterm)
    }
  }
}

async function whileHoldingSignals(run) {
  const release = holdSignals()
  try {
    return await run()
  } finally {
    release()
  }
}

// A fresh directory under the OS temp directory, removed when run returns and
// when it throws (the error reaches the caller unchanged). die() is
// process.exit(1), which skips `finally`, so a synchronous 'exit' listener
// removes the directory while run is in progress. A SIGINT or a SIGTERM in that
// time ends the running children, then the process exits with 130 or 143 and the
// same listener removes the directory. Every listener is taken off again when
// run is done.
async function withOwnTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dorado-staging-refresh-'))
  const remove = () => fs.rmSync(dir, { recursive: true, force: true })
  process.on('exit', remove)
  const release = holdSignals()
  try {
    return await run(dir)
  } finally {
    release()
    process.removeListener('exit', remove)
    remove()
  }
}

// The steps the refresh runs as child processes. In CI the output of a child
// (pg_dump, pg_restore, psql, migrate, a verifier) is written to files under
// $RUNNER_TEMP/refresh-output, pass or fail, and the log carries the step's
// label and its exit code only. The workflow's `if: always()` step removes that
// directory together with the dump. Outside CI a failing child's output is
// printed, as it always was.
const textOf = (b) => (b == null ? '' : b.toString())
let keptSteps = 0
function keepStepOutput(label, stdout, stderr) {
  const dir = path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'refresh-output')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  keptSteps += 1
  const slug = label.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60)
  const stem = path.join(dir, `${String(keptSteps).padStart(2, '0')}-${slug}`)
  fs.writeFileSync(`${stem}.stdout`, scrub(textOf(stdout)), { mode: 0o600 })
  fs.writeFileSync(`${stem}.stderr`, scrub(textOf(stderr)), { mode: 0o600 })
}

const exitOf = (r) => r.status ?? r.error ?? `signal ${r.signal}`

function stepFinished(name, start, r) {
  const secs = ((Date.now() - start) / 1000).toFixed(1)
  const failed = r.status !== 0 || r.error
  if (inCi()) keepStepOutput(name, r.stdout, r.stderr)
  else if (failed) console.log(scrub(`${textOf(r.stdout)}${textOf(r.stderr)}`))
  if (failed) die(`${name} FAILED after ${secs}s (exit ${exitOf(r)})`)
  log(`${name} ok (${secs}s)`)
}

// Runs one child process and gives back how it ended with everything it wrote.
// The event loop is free while the child runs, so a signal is handled at once.
// After a signal the promise does not settle, so no later step starts and no
// failure is reported for a child that was ended on purpose.
async function runChild(bin, args, { cwd, env, input } = {}) {
  if (stopping !== null) await never()
  const child = spawn(bin, args, {
    cwd,
    env,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  })
  running.add(child)
  const out = []
  const err = []
  child.stdout.on('data', (d) => out.push(d))
  child.stderr.on('data', (d) => err.push(d))
  if (input !== undefined) {
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  }
  const ended = await new Promise((resolve) => {
    child.on('error', (error) => resolve({ error }))
    child.on('close', (status, signal) => resolve({ status, signal }))
  })
  running.delete(child)
  // A terminal sends Ctrl-C to the child and to this script together. The child can be
  // seen to end before this script sees its own signal, so a child that ended by a
  // signal gets a short wait for the handler.
  if (stopping === null && (ended.signal === 'SIGINT' || ended.signal === 'SIGTERM')) {
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  if (stopping !== null) await never()
  return { ...ended, stdout: Buffer.concat(out), stderr: Buffer.concat(err) }
}

async function sh(bin, args, label) {
  const start = Date.now()
  const r = await runChild(bin, args)
  stepFinished(label, start, r)
}

async function runNode(scriptRelPath, args, env = {}, label) {
  const start = Date.now()
  const r = await runChild(process.execPath, [path.join(API_DIR, scriptRelPath), ...args], {
    cwd: API_DIR,
    env: { ...process.env, ...env },
  })
  stepFinished(label ?? scriptRelPath, start, r)
}

// The message of a failed psql, pg_dump or pg_restore call. Outside CI: the
// headline and the child's output. In CI: the headline and the exit code, with
// the output kept in a file.
function failureText(headline, r, sep = '\n') {
  if (!inCi()) return `${headline}${sep}${scrub(textOf(r.stderr) || textOf(r.stdout))}`
  keepStepOutput(headline, r.stdout, r.stderr)
  return `${headline} (exit ${exitOf(r)})`
}

if (process.argv.includes('--self-test')) {
  const { selfTest } = await import('./lib/self-test-harness.ts')

  // Section C of docs/waves/ci-hardening.md. These cases test two behaviours as
  // pure functions that refresh-staging.mjs must provide (declared as `function`
  // declarations, or bound above this branch):
  //
  //   assertDumpOutOutsideWorkTree(dumpOut, workTreeRoot)
  //     Synchronous. Returns when the path --dump-out names resolves outside the
  //     work tree; throws an Error whose message says why (the work tree) when it
  //     resolves inside it or into it. The caller turns that into die() before
  //     any connection string is read. "Resolves" means lexically (`..`) and
  //     through symlinks, including a symlink that points at a file which does
  //     not exist yet, for a path whose tail does not exist yet.
  //
  //   withOwnTempDir(run)  ->  Promise of whatever run returns
  //     Makes a fresh directory under os.tmpdir(), calls run(dir) (sync or async)
  //     and removes the directory, recursively, on every exit path: run returns,
  //     run throws (the error propagates unchanged), and a die() inside run -
  //     process.exit does not run `finally`, so a synchronous process 'exit'
  //     listener that removes the directory exists while run is in progress and
  //     is removed again when withOwnTempDir returns.
  //
  // A case never runs the script's main path. Each one is spawned as
  // `--self-test --case <name>`, builds its own fixture under os.tmpdir(), and
  // reads no connection string, spawns no pg_dump, pg_restore or psql.
  const seam = (name, get) => {
    let f
    try {
      f = get()
    } catch {
      f = undefined
    }
    if (typeof f !== 'function') {
      throw new Error(
        `${name} is not defined in scripts/refresh-staging.mjs (declare it as a function, ` +
          'or bind it above the --self-test branch)'
      )
    }
    return f
  }
  const need = (ok, msg) => {
    if (!ok) throw new Error(msg)
  }
  const assertOutside = () =>
    seam('assertDumpOutOutsideWorkTree', () => assertDumpOutOutsideWorkTree)
  const ownTempDir = () => seam('withOwnTempDir', () => withOwnTempDir)

  const refuses = (dumpOut, root) => {
    try {
      assertOutside()(dumpOut, root)
    } catch (e) {
      if (/is not defined in scripts/.test(String(e?.message))) throw e
      need(
        /work(?:ing)? ?tree/i.test(String(e?.message)),
        `refused ${dumpOut}, but the message does not say why (the work tree): ${e?.message}`
      )
      return
    }
    throw new Error(`accepted ${dumpOut}, which resolves into the work tree ${root}`)
  }
  const accepts = (dumpOut, root) => {
    const f = assertOutside()
    try {
      f(dumpOut, root)
    } catch (e) {
      throw new Error(`refused ${dumpOut}, which is outside ${root}: ${e?.message}`)
    }
  }

  const withFixture = async (run) => {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-staging-pure-')))
    try {
      const wt = path.join(base, 'wt')
      fs.mkdirSync(path.join(wt, 'sub'), { recursive: true })
      fs.mkdirSync(path.join(wt, '.git'))
      for (const d of ['out', 'wt-other', 'elsewhere']) fs.mkdirSync(path.join(base, d))
      fs.symlinkSync(path.join(wt, 'sub'), path.join(base, 'link-to-tree'))
      fs.symlinkSync(path.join(wt, 'sub', 'x.dump'), path.join(base, 'dangling.dump'))
      fs.symlinkSync(wt, path.join(base, 'wt-link'))
      return await run({ base, wt })
    } finally {
      fs.rmSync(base, { recursive: true, force: true })
    }
  }
  const REPO_ROOT = path.resolve(API_DIR, '..')
  const tmpReal = fs.realpathSync(os.tmpdir())

  // Cases that run the script itself, or one of its helpers, in a child process.
  //
  // What these cases need from the script (docs/waves/ci-hardening.md, rules 1-4):
  //   - sh(bin, args, label) and runNode(scriptRelPath, args, env, label) are
  //     callable from this branch: function declarations, using only what is
  //     bound above it. With GITHUB_ACTIONS=true they print the label and the
  //     exit code of a step, never what the child printed, and keep that output
  //     in files under $RUNNER_TEMP/refresh-output, pass or fail.
  //   - describeEndpoint(url) takes a URL and returns the text a log line holds
  //     for it: host:port as hostPort() gives it, and in CI text with no host
  //     and no port. Every line that names a database host in CI uses it.
  //   - withOwnTempDir(run) removes its directory when SIGINT or SIGTERM ends
  //     the process (exit 130 and 143) and leaves no signal listener after run.
  //
  // A child gets an environment built here by hand: PATH, HOME, a TMPDIR of its
  // own, PG_BIN pointing at stand-in tools, and the few values the case names.
  // Nothing else is copied from this process, so no connection string reaches a
  // child, and the stand-ins are the only Postgres tools a child can start. Each
  // URL a case passes names port 1 of the loopback interface, where nothing
  // listens.
  const SCRIPT = new URL(import.meta.url).pathname
  const FAKE_SOURCE = 'postgres://u:p@127.0.0.1:1/none'
  const FAKE_STAGING = 'postgres://u:p@127.0.0.1:1/staging'
  const STAND_IN_PG_DUMP =
    '#!/bin/sh\n' +
    '# writes the file named by -f, then fails\n' +
    'out=\n' +
    'while [ "$#" -gt 0 ]; do\n' +
    '  if [ "$1" = "-f" ]; then out="$2"; fi\n' +
    '  shift\n' +
    'done\n' +
    'if [ -n "$out" ]; then printf "PGDMP stand-in\\n" > "$out"; fi\n' +
    'echo "stand-in pg_dump ran" >&2\n' +
    'exit 1\n'
  const standInOther = (tool) => `#!/bin/sh\necho "stand-in ${tool} was started" >&2\nexit 97\n`
  const writeStandIns = (dir) => {
    fs.mkdirSync(dir, { recursive: true })
    const put = (name, body) => {
      fs.writeFileSync(path.join(dir, name), body)
      fs.chmodSync(path.join(dir, name), 0o755)
    }
    put('pg_dump', STAND_IN_PG_DUMP)
    for (const tool of ['psql', 'pg_restore']) put(tool, standInOther(tool))
  }
  const childEnv = (base, extra = {}) => {
    const tmp = path.join(base, 'tmp')
    fs.mkdirSync(tmp, { recursive: true })
    writeStandIns(path.join(base, 'pgbin'))
    return {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: process.env.HOME ?? base,
      TMPDIR: tmp,
      PG_BIN: path.join(base, 'pgbin'),
      ...extra,
    }
  }
  const inScratch = (run) => async () => {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-staging-child-')))
    try {
      return await run(base)
    } finally {
      fs.rmSync(base, { recursive: true, force: true })
    }
  }
  const spawnNode = (args, env, cwd) => {
    const r = spawnSync(process.execPath, args, { env, cwd, encoding: 'utf8', timeout: 60_000 })
    return {
      status: r.status,
      signal: r.signal,
      out: `${r.stdout ?? ''}${r.stderr ?? ''}`,
      error: r.error,
    }
  }
  const runScript = (args, env, cwd) => spawnNode([SCRIPT, ...args], env, cwd)
  const runDriver = (driver, env, cwd) =>
    spawnNode([SCRIPT, '--self-test', '--case', driver], env, cwd)
  const tail = (s) => s.trim().split('\n').slice(-8).join(' | ')
  const walkFiles = (dir, out = []) => {
    let names = []
    try {
      names = fs.readdirSync(dir)
    } catch {}
    for (const n of names) {
      const p = path.join(dir, n)
      if (fs.statSync(p).isDirectory()) walkFiles(p, out)
      else out.push(p)
    }
    return out
  }

  // The same step script is run through sh() and through runNode(). It prints
  // MARKER to stdout and to stderr, then exits with the code the case picks.
  const MARKER = 'ROW-PAYLOAD-5c1e9a'
  const writeStepScript = (base, code) => {
    const f = path.join(base, 'step.mjs')
    fs.writeFileSync(
      f,
      `console.log(${JSON.stringify(MARKER)})\nconsole.error(${JSON.stringify(MARKER)})\n` +
        `process.exit(${code})\n`
    )
    return f
  }

  // What a helper prints, and where the child output goes, with GITHUB_ACTIONS
  // set or not. Returns what the case needs to look at.
  const helperRun = (base, driver, code, githubActions) => {
    const runner = path.join(base, 'runner')
    fs.mkdirSync(runner, { recursive: true })
    const env = childEnv(base, {
      STEP_SCRIPT: writeStepScript(base, code),
      ...(githubActions === undefined
        ? {}
        : { GITHUB_ACTIONS: githubActions, RUNNER_TEMP: runner }),
    })
    const r = runDriver(driver, env, base)
    const filesWithMarker = () =>
      walkFiles(runner).filter((f) => fs.readFileSync(f, 'utf8').includes(MARKER))
    return { r, runner, filesWithMarker }
  }
  const HELPERS = [
    ['sh()', 'driver: sh() runs the step script', 'step one'],
    ['runNode()', 'driver: runNode() runs the step script', 'step two'],
  ]
  const EXIT_THREE = /exit(?: code)?[ :=]+3\b/i
  const ciFailing = (driver, label) =>
    inScratch(async (base) => {
      const { r, runner, filesWithMarker } = helperRun(base, driver, 3, 'true')
      need(r.status === 1, `the run ended with ${r.status}, not 1: ${tail(r.out)}`)
      need(r.out.includes(label), `the output does not name the step "${label}": ${tail(r.out)}`)
      need(EXIT_THREE.test(r.out), `the output does not give the exit code 3: ${tail(r.out)}`)
      need(!r.out.includes(MARKER), 'the output of the child step reached the printed output')
      const held = filesWithMarker()
      need(held.length > 0, `no file under RUNNER_TEMP holds the output of the child step`)
      need(
        held.some((f) => f.startsWith(path.join(runner, 'refresh-output') + path.sep)),
        `the output of the child step is not under RUNNER_TEMP/refresh-output: ${held.join(', ')}`
      )
    })
  const ciPassing = (driver, label) =>
    inScratch(async (base) => {
      const { r, runner, filesWithMarker } = helperRun(base, driver, 0, 'true')
      need(r.status === 0, `the run ended with ${r.status}, not 0: ${tail(r.out)}`)
      need(r.out.includes(label), `the output does not name the step "${label}": ${tail(r.out)}`)
      need(!r.out.includes(MARKER), 'the output of the child step reached the printed output')
      const held = filesWithMarker()
      need(
        held.some((f) => f.startsWith(path.join(runner, 'refresh-output') + path.sep)),
        `the output of the child step is not under RUNNER_TEMP/refresh-output: ${held.join(', ')}`
      )
    })
  const outsideCiFailing = (driver, label) =>
    inScratch(async (base) => {
      for (const githubActions of [undefined, 'false']) {
        const { r } = helperRun(base, driver, 3, githubActions)
        const when = `GITHUB_ACTIONS ${githubActions === undefined ? 'unset' : `=${githubActions}`}`
        need(r.status === 1, `${when}: the run ended with ${r.status}, not 1: ${tail(r.out)}`)
        need(r.out.includes(label), `${when}: the output does not name "${label}": ${tail(r.out)}`)
        need(r.out.includes(MARKER), `${when}: the output of a failing child step is not printed`)
      }
    })

  const signalExit = (sig, code) =>
    inScratch(async (base) => {
      const env = childEnv(base)
      const r = runDriver(`driver: ${sig} inside the own temp directory run`, env, base)
      const dir = /own-dir (\S+)/.exec(r.out)?.[1]
      need(dir, `run was never entered: ${tail(r.out)}`)
      need(
        dir.startsWith(env.TMPDIR + path.sep),
        `the own directory ${dir} is not under the child's TMPDIR ${env.TMPDIR}`
      )
      const problems = []
      if (r.status !== code) {
        problems.push(
          `${sig} ended the process with exit ${r.status} (signal ${r.signal}), not ${code}`
        )
      }
      if (fs.existsSync(dir)) problems.push(`${dir} remains after ${sig}`)
      need(problems.length === 0, problems.join('; '))
    })

  const ENDPOINT_URL = 'postgres://ro:x@prod.example.internal:6543/prod_readonly'
  const endpointOf = (base, ci) => {
    const r = runDriver(
      'driver: describeEndpoint of the URL in ENDPOINT_URL',
      childEnv(base, { ENDPOINT_URL, ...(ci ? { GITHUB_ACTIONS: 'true' } : {}) }),
      base
    )
    const m = /^endpoint=(.*)$/m.exec(r.out)
    need(r.status === 0 && m, `describeEndpoint could not be called: ${tail(r.out)}`)
    return m[1]
  }

  // The dry run stops before any connection: a plan is printed and the process
  // exits 0.
  const DRY_ARGS = [
    '--url',
    'postgresql://u:p@staging.example.internal:5499/staging',
    '--from',
    'postgresql://ro:x@prod.example.internal:6543/prod_readonly',
  ]

  // ---- output in CI, signals and --from-env (docs/waves/ci-hardening.md) ----
  // What these cases need from the script:
  //   - sh() and runNode() may return a promise (the drivers above await them). While a
  //     step runs, a SIGINT or a SIGTERM sent to the script's own pid ends that step, starts
  //     no later step, removes the own temp directory and exits 130 or 143.
  //   - --from-env <NAME> reads the source connection string from the variable NAME. It does
  //     not go with --from, --dump or --test-db-only: exit 1, and the message names --from-env
  //     (or --test-db-only). A variable that is unset, empty or not a connection string is a
  //     refusal that names NAME and prints nothing of the value.
  //   - In CI the line that names the dump gives no size. Outside CI it is
  //     DUMP_FILE=<path> (<n> MB), as it was.
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const until = async (ms, test) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (test()) return true
      await sleep(50)
    }
    return test()
  }
  const hasProc = fs.existsSync('/proc/self/stat')
  // A process that is a zombie does not count as running.
  const alive = (pid) => {
    if (hasProc) {
      try {
        const st = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
        return st[st.lastIndexOf(')') + 2] !== 'Z'
      } catch {
        return false
      }
    }
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  // True for the process a stand-in turned into with `exec sleep`; a pid is only
  // signalled when it still is that process.
  const isStandInSleep = (pid) => {
    if (!hasProc) return true
    try {
      return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').startsWith('sleep')
    } catch {
      return false
    }
  }
  const putTool = (base, name, body) => {
    const f = path.join(base, 'pgbin', name)
    fs.writeFileSync(f, body)
    fs.chmodSync(f, 0o755)
  }
  const FIND_DUMP_PATH =
    'out=\nwhile [ "$#" -gt 0 ]; do\n  if [ "$1" = "-f" ]; then out="$2"; fi\n  shift\ndone\n'
  const startedTool = (marker) => `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nexit 97\n`

  // Tools for the cases that look at what a failing psql, pg_dump or pg_restore prints.
  const ROW = 'ROW-PAYLOAD-77aa31'
  const DB_HOST = 'db.example.internal'
  const PSQL_FAILS = `#!/bin/sh\necho 'psql: error: connection to server at "${DB_HOST}" (10.0.0.9), port 6543 failed ${ROW}' >&2\nexit 2\n`
  const PSQL_FAILS_ON_TEMPLATE =
    '#!/bin/sh\ncase "$*" in\n  *TEMPLATE*) echo "template copy refused" >&2; exit 1 ;;\nesac\nexit 0\n'
  const PG_DUMP_TO_STDOUT = '#!/bin/sh\nprintf "PGDMP stand-in"\nexit 0\n'
  const PG_DUMP_TO_STDOUT_FAILS = `#!/bin/sh\necho "pg_dump: error: ${ROW}" >&2\nexit 3\n`
  const PG_RESTORE_FAILS =
    '#!/bin/sh\ncat > /dev/null\n' +
    `echo 'pg_restore: error: COPY failed for table "details": Failing row contains (42, ${ROW}, 021000021)' >&2\nexit 1\n`
  // writes three mebibytes to the file named by -f and succeeds
  const PG_DUMP_WRITES_3_MIB = `#!/bin/sh\n${FIND_DUMP_PATH}head -c 3145728 /dev/zero > "$out"\nexit 0\n`

  const KEPT = 'refresh-output'
  const heldRows = (runner) =>
    walkFiles(runner).filter((f) => fs.readFileSync(f, 'utf8').includes(ROW))
  const keptUnderOutputDir = (runner, held) =>
    held.some((f) => f.startsWith(path.join(runner, KEPT) + path.sep))
  const EXIT_OF = (n) => new RegExp(`exit(?: code)?[ :=]+${n}\\b`, 'i')

  // A --test-db-only --commit run against stand-in tools: the psql calls, and the
  // pg_dump | pg_restore clone of test_ci when the template copy is refused.
  const testDbRun = (base, tools, ci) => {
    const runner = path.join(base, 'runner')
    fs.mkdirSync(runner, { recursive: true })
    const env = childEnv(base, ci ? { GITHUB_ACTIONS: 'true', RUNNER_TEMP: runner } : {})
    for (const [name, body] of Object.entries(tools)) putTool(base, name, body)
    const r = runScript(['--url', FAKE_STAGING, '--test-db-only', '--commit'], env, base)
    return { r, runner }
  }
  const ciKeepsOutput = ({ tools, headline, code }) =>
    inScratch(async (base) => {
      const { r, runner } = testDbRun(base, tools, true)
      need(r.status === 1, `the run ended with ${r.status}, not 1: ${tail(r.out)}`)
      need(r.out.includes(headline), `the output does not name "${headline}": ${tail(r.out)}`)
      need(
        EXIT_OF(code).test(r.out),
        `the output does not give the exit code ${code}: ${tail(r.out)}`
      )
      for (const part of [ROW, DB_HOST, '10.0.0.9', '6543']) {
        need(
          !r.out.includes(part),
          `the output of the failing child reached the printed output ("${part}"): ${tail(r.out)}`
        )
      }
      const held = heldRows(runner)
      need(held.length > 0, 'no file under RUNNER_TEMP holds the output of the failing child')
      need(
        keptUnderOutputDir(runner, held),
        `the output of the failing child is not under RUNNER_TEMP/${KEPT}: ${held.join(', ')}`
      )
    })
  const outsideCiPrints = ({ tools, headline }) =>
    inScratch(async (base) => {
      const { r } = testDbRun(base, tools, false)
      need(r.status === 1, `the run ended with ${r.status}, not 1: ${tail(r.out)}`)
      need(r.out.includes(headline), `the output does not name "${headline}": ${tail(r.out)}`)
      need(
        r.out.includes(ROW),
        `the output of a failing child is not printed outside CI: ${tail(r.out)}`
      )
    })
  const CLONE_TOOLS = {
    psql: PSQL_FAILS_ON_TEMPLATE,
    pg_dump: PG_DUMP_TO_STDOUT,
    pg_restore: PG_RESTORE_FAILS,
  }
  const CLONE_DUMP_FAILS = {
    psql: PSQL_FAILS_ON_TEMPLATE,
    pg_dump: PG_DUMP_TO_STDOUT_FAILS,
    pg_restore: standInOther('pg_restore'),
  }

  // A pg_dump that wrote part of the dump to its standard output and then failed. The part
  // is the dump, so no printed line and no kept file holds it; the note on its standard error
  // is what a run keeps in CI.
  const DUMP_PART = 'DUMP-PART-b41f7c'
  const PG_DUMP_PART_THEN_FAILS = `#!/bin/sh\nprintf "${DUMP_PART}"\necho "pg_dump: error: ${ROW}" >&2\nexit 3\n`
  const PG_DUMP_PART_THEN_FAILS_SILENT = `#!/bin/sh\nprintf "${DUMP_PART}"\nexit 3\n`
  const cloneDumpFailsWith = (pgDump) => ({
    psql: PSQL_FAILS_ON_TEMPLATE,
    pg_dump: pgDump,
    pg_restore: standInOther('pg_restore'),
  })
  const cloneToolsThatPass = () => ({
    psql: PSQL_FAILS_ON_TEMPLATE,
    pg_dump: PG_DUMP_TO_STDOUT,
    pg_restore: '#!/bin/sh\ncat > /dev/null\nexit 0\n',
  })

  // The clone of test_ci in CI with every child passing: the template copy is refused,
  // then a pg_dump and a pg_restore finish. Each of the three writes a note to its
  // standard error, and the pg_dump writes the dump to its standard output.
  const TEMPLATE_NOTE = 'TEMPLATE-REFUSED-NOTE-2b7f'
  const CLONE_DUMP_NOTE = 'CLONE-DUMP-NOTE-9d41'
  const CLONE_DUMP_BODY = 'CLONE-DUMP-BODY-6e1d'
  const CLONE_RESTORE_NOTE = 'CLONE-RESTORE-NOTE-c0a8'
  const cloneRunPasses = (base) => {
    const restoreInput = path.join(base, 'restore.in')
    const tools = {
      psql: `#!/bin/sh\ncase "$*" in\n  *TEMPLATE*) echo "${TEMPLATE_NOTE}" >&2; exit 1 ;;\nesac\nexit 0\n`,
      pg_dump: `#!/bin/sh\necho "${CLONE_DUMP_NOTE}" >&2\nprintf "${CLONE_DUMP_BODY}"\nexit 0\n`,
      pg_restore: `#!/bin/sh\ncat > ${JSON.stringify(restoreInput)}\necho "${CLONE_RESTORE_NOTE}" >&2\nexit 0\n`,
    }
    return { ...testDbRun(base, tools, true), restoreInput }
  }
  const keepsNote = ({ r, runner }, note, what) => {
    need(r.status === 0, `the run ended with ${r.status}, not 0: ${tail(r.out)}`)
    need(!r.out.includes(note), `the output of ${what} reached the printed output: ${tail(r.out)}`)
    const held = walkFiles(runner).filter((f) => fs.readFileSync(f, 'utf8').includes(note))
    need(held.length > 0, `no file under RUNNER_TEMP holds the output of ${what}`)
    need(
      keptUnderOutputDir(runner, held),
      `the output of ${what} is not under RUNNER_TEMP/${KEPT}: ${held.join(', ')}`
    )
  }

  // A --from run whose pg_dump succeeds and whose psql fails: the line that names
  // the dump, and the psql call that reads one value (dbExists).
  const fromRunWithFailingPsql = (base, ci) => {
    const runner = path.join(base, 'runner')
    fs.mkdirSync(runner, { recursive: true })
    const env = childEnv(base, {
      PAYOUT_ENCRYPTION_KEY: 'x',
      ...(ci ? { GITHUB_ACTIONS: 'true', RUNNER_TEMP: runner } : {}),
    })
    putTool(base, 'pg_dump', PG_DUMP_WRITES_3_MIB)
    putTool(base, 'psql', PSQL_FAILS)
    const r = runScript(['--url', FAKE_STAGING, '--from', FAKE_SOURCE, '--commit'], env, base)
    return { r, runner, env }
  }

  // A signal sent to the script's own pid, while a stand-in pg_dump that wrote its
  // file is waiting: the script ends that child, starts no later step, removes its
  // own temp directory and exits 130 or 143. Every wait is bounded, and the script
  // and the stand-in are stopped by pid in the end if they are still there.
  const WAITING_PG_DUMP = (pidFile) =>
    `#!/bin/sh\n${FIND_DUMP_PATH}` +
    'if [ -n "$out" ]; then printf "PGDMP stand-in\\n" > "$out"; fi\n' +
    `echo $$ > ${JSON.stringify(pidFile)}\nexec sleep 600\n`
  // With dumpOut the run names its own dump file: the script ends the child and the run, and
  // leaves that file to the caller.
  const signalMainPath = (sig, code, { dumpOut = false } = {}) =>
    inScratch(async (base) => {
      const env = childEnv(base, { PAYOUT_ENCRYPTION_KEY: 'x' })
      const pidFile = path.join(base, 'pg_dump.pid')
      const keptDump = path.join(base, 'kept', 'prod.dump')
      if (dumpOut) fs.mkdirSync(path.dirname(keptDump))
      putTool(base, 'pg_dump', WAITING_PG_DUMP(pidFile))
      const started = (tool) => path.join(base, `${tool}.started`)
      for (const tool of ['psql', 'pg_restore']) putTool(base, tool, startedTool(started(tool)))
      const child = spawn(
        process.execPath,
        [
          SCRIPT,
          '--url',
          FAKE_STAGING,
          '--from',
          FAKE_SOURCE,
          ...(dumpOut ? ['--dump-out', keptDump] : []),
          '--commit',
        ],
        { env, cwd: base, stdio: ['ignore', 'pipe', 'pipe'] }
      )
      let out = ''
      child.stdout.on('data', (d) => (out += d))
      child.stderr.on('data', (d) => (out += d))
      const exited = new Promise((resolve) =>
        child.on('exit', (status, signal) => resolve({ status, signal }))
      )
      let standIn = null
      let limit
      const body = async () => {
        const up = await until(
          15_000,
          () => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim() !== ''
        )
        need(up, `the stand-in pg_dump did not start: ${tail(out)}`)
        standIn = Number(fs.readFileSync(pidFile, 'utf8').trim())
        need(
          dumpOut
            ? fs.existsSync(keptDump)
            : walkFiles(env.TMPDIR).some((f) => path.basename(f) === 'prod.dump'),
          `the stand-in pg_dump wrote no dump file where the run keeps it: ${tail(out)}`
        )
        child.kill(sig)
        const ended = await Promise.race([exited, sleep(8_000).then(() => null)])
        const problems = []
        if (ended === null) problems.push(`the script was still running 8 s after ${sig}`)
        else if (ended.status !== code) {
          problems.push(
            `${sig} ended the script with exit ${ended.status} (signal ${ended.signal}), not ${code}`
          )
        }
        if (!(await until(3_000, () => !alive(standIn)))) {
          problems.push(`the stand-in pg_dump (pid ${standIn}) is still running 3 s after ${sig}`)
        }
        const left = fs.readdirSync(env.TMPDIR)
        if (left.length) problems.push(`TMPDIR still holds ${left.join(', ')}`)
        if (dumpOut && !fs.existsSync(keptDump)) {
          problems.push(`the file --dump-out names was removed after ${sig}`)
        }
        for (const tool of ['psql', 'pg_restore']) {
          if (fs.existsSync(started(tool)))
            problems.push(`the stand-in ${tool} was started after ${sig}`)
        }
        need(problems.length === 0, problems.join('; '))
      }
      try {
        await Promise.race([
          body(),
          new Promise((_, reject) => {
            limit = setTimeout(() => reject(new Error('the case ran past its 40 s limit')), 40_000)
          }),
        ])
      } finally {
        clearTimeout(limit)
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
        if (standIn !== null && alive(standIn) && isStandInSleep(standIn)) {
          try {
            process.kill(standIn, 'SIGKILL')
          } catch {}
        }
      }
    })

  // --from-env NAME: the source connection is read from the variable NAME.
  const SRC_NAME = 'SRC_FOR_REFRESH'
  const SRC_VALUE = 'postgres://srcuser:srcpass-4c1d@127.0.0.1:1/none'
  const refusalNames = (args, extra, wants) =>
    inScratch(async (base) => {
      const r = runScript(['--url', FAKE_STAGING, ...args], childEnv(base, extra), base)
      need(r.status === 1, `the run ended with ${r.status}, not a refusal: ${tail(r.out)}`)
      for (const w of wants)
        need(r.out.includes(w), `the refusal does not name "${w}": ${tail(r.out)}`)
      for (const part of [SRC_VALUE, 'srcpass-4c1d', 'srcuser', 'not-a-url-secret-4c1d']) {
        need(
          !r.out.includes(part),
          `the refusal prints a value of the source ("${part}"): ${tail(r.out)}`
        )
      }
    })

  // A source whose scheme is not postgres: or postgresql: is refused by the name of the
  // variable (or of --from), before any child starts, with and without --commit.
  const refusesNonPostgres = (via, value, parts) =>
    inScratch(async (base) => {
      const env = childEnv(base, {
        PAYOUT_ENCRYPTION_KEY: 'x',
        ...(via === '--from-env' ? { [SRC_NAME]: value } : {}),
      })
      const tools = ['pg_dump', 'psql', 'pg_restore']
      const started = (tool) => path.join(base, `${tool}.started`)
      for (const tool of tools) putTool(base, tool, startedTool(started(tool)))
      const source = via === '--from-env' ? ['--from-env', SRC_NAME] : ['--from', value]
      const named = via === '--from-env' ? SRC_NAME : '--from'
      for (const mode of [['--commit'], []]) {
        const when = mode.length ? 'with --commit' : 'without --commit'
        const r = runScript(['--url', FAKE_STAGING, ...source, ...mode], env, base)
        need(
          r.status === 1,
          `${when}: the run ended with ${r.status}, not a refusal: ${tail(r.out)}`
        )
        for (const tool of tools) {
          need(
            !fs.existsSync(started(tool)),
            `${when}: the stand-in ${tool} was started: ${tail(r.out)}`
          )
        }
        need(r.out.includes(named), `${when}: the refusal does not name "${named}": ${tail(r.out)}`)
        for (const part of parts) {
          need(
            !r.out.includes(part),
            `${when}: the refusal holds "${part}" of the value: ${tail(r.out)}`
          )
        }
      }
    })
  // A source the rule accepts is handed to pg_dump as it was given, and the output holds no
  // part of its password.
  const acceptsSource = (via, value) =>
    inScratch(async (base) => {
      const env = childEnv(base, {
        PAYOUT_ENCRYPTION_KEY: 'x',
        ...(via === '--from-env' ? { [SRC_NAME]: value } : {}),
      })
      const argsFile = path.join(base, 'pg_dump.args')
      putTool(
        base,
        'pg_dump',
        `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > ${JSON.stringify(argsFile)}\n` +
          `${FIND_DUMP_PATH}if [ -n "$out" ]; then printf "PGDMP stand-in\\n" > "$out"; fi\nexit 1\n`
      )
      const source = via === '--from-env' ? ['--from-env', SRC_NAME] : ['--from', value]
      const r = runScript(['--url', FAKE_STAGING, ...source, '--commit'], env, base)
      need(r.status === 1, `the run ended with ${r.status}, not 1: ${tail(r.out)}`)
      need(/pg_dump FAILED/.test(r.out), `the run did not reach the pg_dump step: ${tail(r.out)}`)
      const given = fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8').split('\n') : []
      need(given.includes(value), 'pg_dump was not given the value as its source')
      need(
        !r.out.includes('srcpass'),
        `the output holds the password of the source: ${tail(r.out)}`
      )
    })
  // The output filter: a stand-in pg_dump prints its arguments, one on a line, and fails. The
  // script prints that output through its filter (outside CI) or keeps it, filtered, in a file
  // (in CI), so the text holds no part of the source. Outside CI the log names the host and the
  // port of the source on purpose, so the host is looked for in CI only. The child runs with the
  // environment built here: GITHUB_ACTIONS is set or left out by the case and never copied
  // from the process that runs the self-test, so the case gives the same result wherever it runs.
  // The case says found or not found for each part and never prints the output.
  const filtersSource = (via, value, parts, ci) =>
    inScratch(async (base) => {
      const runner = path.join(base, 'runner')
      fs.mkdirSync(runner, { recursive: true })
      const env = childEnv(base, {
        PAYOUT_ENCRYPTION_KEY: 'x',
        ...(ci ? { GITHUB_ACTIONS: 'true', RUNNER_TEMP: runner } : {}),
        ...(via === '--from-env' ? { [SRC_NAME]: value } : {}),
      })
      putTool(
        base,
        'pg_dump',
        `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done >&2\nexit 1\n`
      )
      const source = via === '--from-env' ? ['--from-env', SRC_NAME] : ['--from', value]
      const r = runScript(['--url', FAKE_STAGING, ...source, '--commit'], env, base)
      need(r.status === 1, `the run ended with ${r.status}, not 1`)
      need(/pg_dump FAILED/.test(r.out), 'the run did not reach the pg_dump step')
      const kept = walkFiles(path.join(runner, 'refresh-output'))
        .map((f) => fs.readFileSync(f, 'utf8'))
        .join('\n')
      const text = `${r.out}\n${kept}`
      need(
        text.includes('***SCRUBBED***'),
        'the arguments of the stand-in were not printed through the filter'
      )
      for (const [what, part] of parts) {
        if (!ci && what === 'the host') continue
        need(!text.includes(part), `${what}: found in the output`)
      }
    })
  const HTTP_VALUE = 'http://svcuser:srcpass-9f2b@src-host.example.internal/db'
  const HTTP_PARTS = ['http:', 'svcuser', 'srcpass-9f2b', 'src-host.example.internal']
  const FILE_VALUE = 'file:///x'
  const FILE_PARTS = ['file:', '///x']

  // A source is exactly postgres:// or postgresql:// in lower case, with no white space and no
  // control character in it. Each odd form is refused by the name of the flag or the
  // variable, before any child starts, with no part of the value printed.
  const ODD_SOURCE_TAIL = 'svcuser:srcpass-9f2b@src-host.example.internal/db'
  const ODD_SOURCE_PARTS = ['svcuser', 'srcpass-9f2b', 'src-host.example.internal']
  // A value with one character in the middle of the password, and a value whose part after
  // the prefix is n characters long.
  const insideValue = (ch) => `postgres://svcuser:srcpass${ch}9f2b@src-host.example.internal/db`
  const INSIDE_PARTS = ['svcuser', 'srcpass', '9f2b', 'src-host.example.internal']
  const longTail = (n) => {
    const head = 'svcuser:srcpass-9f2b@src-host.example.internal/'
    return head + 'd'.repeat(n - head.length)
  }
  const ODD_SOURCES = [
    ['a scheme written in capital letters', `POSTGRES://${ODD_SOURCE_TAIL}`, ODD_SOURCE_PARTS],
    ['no // after the scheme', `postgres:${ODD_SOURCE_TAIL}`, ODD_SOURCE_PARTS],
    ['a space before the scheme', ` postgres://${ODD_SOURCE_TAIL}`, ODD_SOURCE_PARTS],
    [
      'a newline inside it',
      `postgres://${ODD_SOURCE_TAIL}\nrest-of-the-value-31c5`,
      [...ODD_SOURCE_PARTS, 'rest-of-the-value-31c5'],
    ],
    [
      'a tab inside it',
      `postgres://svcuser:srcpass-9f2b@src-host.example.internal/d\tb`,
      ODD_SOURCE_PARTS,
    ],
    ['a newline at the end', `postgres://${ODD_SOURCE_TAIL}\n`, ODD_SOURCE_PARTS],
    [
      'a no-break space inside it',
      `postgres://svcuser:srcpass-9f2b@src-host.example.internal/d\u00a0b`,
      ODD_SOURCE_PARTS,
    ],
    [
      'a control character inside it',
      `postgres://svcuser:srcpass-9f2b@src-host.example.internal/d\u001bb`,
      ODD_SOURCE_PARTS,
    ],
    // After the prefix a value holds 1 to 2,040 printable ASCII characters, none of them a
    // space, ', " or a back slash. A real connection string writes any other character
    // percent-encoded.
    ['only the prefix postgres://', 'postgres://', []],
    ['only the prefix postgresql://', 'postgresql://', []],
    ['a single quote inside it', insideValue("'"), INSIDE_PARTS],
    ['a double quote inside it', insideValue('"'), INSIDE_PARTS],
    ['a back slash inside it', insideValue('\\'), INSIDE_PARTS],
    ['a zero width space (U+200B) inside it', insideValue('\u200b'), INSIDE_PARTS],
    ['a soft hyphen (U+00AD) inside it', insideValue('\u00ad'), INSIDE_PARTS],
    ['a letter that is not ASCII inside it', insideValue('\u00e9'), INSIDE_PARTS],
    [
      '2,041 characters after the prefix postgres://',
      `postgres://${longTail(2041)}`,
      ODD_SOURCE_PARTS,
    ],
    [
      '2,041 characters after the prefix postgresql://',
      `postgresql://${longTail(2041)}`,
      ODD_SOURCE_PARTS,
    ],
    // A scheme that only starts like the two.
    ['an ASCII space inside it', insideValue(' '), INSIDE_PARTS],
    ['U+007F inside it', insideValue('\u007f'), INSIDE_PARTS],
    ['the scheme postgresx:', `postgresx://${ODD_SOURCE_TAIL}`, ODD_SOURCE_PARTS],
    ['the scheme postgresql+x:', `postgresql+x://${ODD_SOURCE_TAIL}`, ODD_SOURCE_PARTS],
  ]
  // The sources the rule accepts: percent-encoded characters and a query, and the longest
  // value after either prefix.
  const ACCEPTED_SOURCES = [
    [
      'percent-encoded characters and a query',
      'postgres://svcuser:srcpass%40x9f2b@src-host.example.internal:5432/db?sslmode=require',
    ],
    ['exactly one character after the prefix postgres://', 'postgres://x'],
    ['exactly one character after the prefix postgresql://', 'postgresql://x'],
    ['exactly 2,040 characters after the prefix postgres://', `postgres://${longTail(2040)}`],
    ['exactly 2,040 characters after the prefix postgresql://', `postgresql://${longTail(2040)}`],
  ]
  // The sources whose printed form the output filter must cover in full, with the parts the
  // printed text must not hold.
  const FILTERED_SOURCES = [
    [
      'percent-encoded characters and a query',
      'postgres://svcuser:srcpass%40x9f2b@src-host.example.internal:5432/db?sslmode=require',
      [
        ['the user', 'svcuser'],
        ['the password in its percent-encoded form', 'srcpass%40x9f2b'],
        ['the host', 'src-host.example.internal'],
        ['the query', 'sslmode=require'],
      ],
    ],
    [
      '2,040 characters after the prefix',
      `postgres://${longTail(2040)}`,
      [
        ['the password', 'srcpass-9f2b'],
        ['the host', 'src-host.example.internal'],
        ['the long tail', 'd'.repeat(40)],
      ],
    ],
  ]

  const PURE = {
    '--dump-out directly inside the work tree is refused': () =>
      withFixture(({ wt }) => refuses(path.join(wt, 'prod.dump'), wt)),
    '--dump-out under sub-directories that do not exist yet, inside the work tree, is refused':
      () => withFixture(({ wt }) => refuses(path.join(wt, 'a', 'b', 'c', 'prod.dump'), wt)),
    '--dump-out that is the work tree itself is refused': () =>
      withFixture(({ wt }) => refuses(wt, wt)),
    '--dump-out that reaches the work tree through `..` is refused': () =>
      withFixture(({ base, wt }) => refuses(`${base}/elsewhere/../wt/prod.dump`, wt)),
    '--dump-out that reaches the work tree through a symlinked directory is refused': () =>
      withFixture(({ base, wt }) => refuses(path.join(base, 'link-to-tree', 'prod.dump'), wt)),
    '--dump-out that is a symlink to a file that does not exist yet in the work tree is refused':
      () => withFixture(({ base, wt }) => refuses(path.join(base, 'dangling.dump'), wt)),
    '--dump-out inside the work tree is refused when the root is given as a symlink': () =>
      withFixture(({ base, wt }) =>
        refuses(path.join(wt, 'prod.dump'), path.join(base, 'wt-link'))
      ),
    '--dump-out inside the real repository work tree is refused': () =>
      refuses(path.join(REPO_ROOT, 'prod.dump'), REPO_ROOT),
    '--dump-out outside the work tree is accepted': () =>
      withFixture(({ base, wt }) => accepts(path.join(base, 'out', 'prod.dump'), wt)),
    '--dump-out under a directory that does not exist yet, outside the work tree, is accepted':
      () => withFixture(({ base, wt }) => accepts(path.join(base, 'new', 'sub', 'prod.dump'), wt)),
    '--dump-out beside the work tree with a name that starts the same way is accepted': () =>
      withFixture(({ base, wt }) => accepts(path.join(base, 'wt-other', 'prod.dump'), wt)),
    '--dump-out that starts inside the work tree and leaves it through `..` is accepted': () =>
      withFixture(({ base, wt }) => accepts(`${wt}/../out/prod.dump`, wt)),
    '--dump-out under the OS temp directory is accepted for the real repository work tree': () =>
      accepts(path.join(os.tmpdir(), 'refresh-staging-never-written.dump'), REPO_ROOT),

    'own temp dir: gone after run returns, and run gets a real directory under the OS temp dir':
      async () => {
        let seen
        const out = await ownTempDir()(async (d) => {
          seen = d
          need(typeof d === 'string' && fs.statSync(d).isDirectory(), 'run got no directory')
          need(
            fs.realpathSync(d).startsWith(tmpReal + path.sep),
            `${d} is not under the OS temp directory ${tmpReal}`
          )
          fs.mkdirSync(path.join(d, 'sub'))
          fs.writeFileSync(path.join(d, 'sub', 'prod.dump'), 'PGDMP pretend')
          return 7
        })
        need(out === 7, 'withOwnTempDir did not return what run returned')
        need(!fs.existsSync(seen), `${seen} is still there after run returned`)
      },
    'own temp dir: gone after run rejects, and the error reaches the caller unchanged':
      async () => {
        const withOwn = ownTempDir()
        let seen
        let caught
        try {
          await withOwn(async (d) => {
            seen = d
            fs.writeFileSync(path.join(d, 'prod.dump'), 'PGDMP pretend')
            throw new Error('boom')
          })
        } catch (e) {
          caught = e
        }
        need(caught?.message === 'boom', 'the error from run was swallowed or replaced')
        need(!fs.existsSync(seen), `${seen} is still there after run rejected`)
      },
    'own temp dir: gone after run throws synchronously': async () => {
      const withOwn = ownTempDir()
      let seen
      let caught
      try {
        await withOwn((d) => {
          seen = d
          fs.writeFileSync(path.join(d, 'prod.dump'), 'PGDMP pretend')
          throw new Error('boom')
        })
      } catch (e) {
        caught = e
      }
      need(caught?.message === 'boom', 'the error from run was swallowed or replaced')
      need(!fs.existsSync(seen), `${seen} is still there after run threw`)
    },
    "own temp dir: gone when run ends in process.exit (a refusal), through its 'exit' listener":
      async () => {
        const before = new Set(process.listeners('exit'))
        let seen
        await ownTempDir()(async (d) => {
          seen = d
          fs.writeFileSync(path.join(d, 'prod.dump'), 'PGDMP pretend')
          const added = process.listeners('exit').filter((l) => !before.has(l))
          need(
            added.length > 0,
            "no process 'exit' listener exists while run is in progress, so die() " +
              '(process.exit) would leave the directory behind'
          )
          for (const l of added) l(1)
          need(!fs.existsSync(d), "the directory survives its own 'exit' listener")
        })
        need(!fs.existsSync(seen), `${seen} is still there`)
      },
    "own temp dir: leaves no 'exit' listener behind, after a return or after a throw": async () => {
      const start = process.listenerCount('exit')
      await ownTempDir()(async () => {})
      need(process.listenerCount('exit') === start, "an 'exit' listener remains after a return")
      try {
        await ownTempDir()(async () => {
          throw new Error('boom')
        })
      } catch {}
      need(process.listenerCount('exit') === start, "an 'exit' listener remains after a throw")
    },
    'own temp dir: each call gets its own directory': async () => {
      const seen = []
      for (let i = 0; i < 2; i++) await ownTempDir()(async (d) => void seen.push(d))
      need(seen[0] !== seen[1], 'two calls were given the same directory')
      for (const d of seen) need(!fs.existsSync(d), `${d} is still there`)
    },
    '--dump-out that reaches the work tree through a symlinked directory and then `..` is refused':
      () => withFixture(({ base, wt }) => refuses(`${base}/link-to-tree/../x.dump`, wt)),
    '--dump-out given as a relative path is resolved against the working directory, and refused inside the work tree':
      () =>
        withFixture(({ wt }) => {
          const before = process.cwd()
          process.chdir(wt)
          try {
            refuses('x.dump', wt)
          } finally {
            process.chdir(before)
          }
        }),
    '--dump-out given as a relative path is accepted when the working directory is outside the work tree':
      () =>
        withFixture(({ base, wt }) => {
          const before = process.cwd()
          process.chdir(path.join(base, 'out'))
          try {
            accepts('x.dump', wt)
          } finally {
            process.chdir(before)
          }
        }),

    'own temp dir: leaves no SIGINT or SIGTERM listener behind, after a return or after a throw':
      async () => {
        const count = () => [process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')]
        const start = count()
        await ownTempDir()(async () => {})
        need(count().join() === start.join(), 'a signal listener remains after a return')
        try {
          await ownTempDir()(async () => {
            throw new Error('boom')
          })
        } catch {}
        need(count().join() === start.join(), 'a signal listener remains after a throw')
      },
    'own temp dir: a SIGINT while run is in progress removes the directory, and the process exits 130':
      signalExit('SIGINT', 130),
    'own temp dir: a SIGTERM while run is in progress removes the directory, and the process exits 143':
      signalExit('SIGTERM', 143),

    'main path: a --dump-out inside the work tree is refused before any target is read': inScratch(
      async (base) => {
        const r = runScript(
          ['--from', FAKE_SOURCE, '--dump-out', path.join(REPO_ROOT, 'x.dump')],
          childEnv(base),
          base
        )
        need(r.status !== null && r.status !== 0, `the run ended with ${r.status}, not a refusal`)
        need(
          /work(?:ing)? ?tree/i.test(r.out),
          `the refusal does not name the work tree: ${tail(r.out)}`
        )
        need(
          !r.out.includes('STAGING_DATABASE_URL'),
          `the run asked for the target before it checked the path: ${tail(r.out)}`
        )
      }
    ),
    'main path: a --from run with no --dump-out keeps its dump in a directory of its own and removes it when pg_dump fails':
      inScratch(async (base) => {
        const env = childEnv(base, { PAYOUT_ENCRYPTION_KEY: 'x' })
        const r = runScript(['--url', FAKE_STAGING, '--from', FAKE_SOURCE, '--commit'], env, base)
        need(r.status === 1, `the run ended with ${r.status}, not 1: ${tail(r.out)}`)
        need(
          /pg_dump FAILED/.test(r.out) && r.out.includes('stand-in pg_dump ran'),
          `the run did not stop at the pg_dump step: ${tail(r.out)}`
        )
        need(
          r.out.includes(env.TMPDIR + path.sep),
          `the dump was not written under the child's TMPDIR: ${tail(r.out)}`
        )
        const left = fs.readdirSync(env.TMPDIR)
        need(left.length === 0, `TMPDIR still holds ${left.join(', ')} after the run`)
      }),

    'ci output: sh() prints the step label and exit code, and keeps the output of a failing child in a file under RUNNER_TEMP/refresh-output':
      ciFailing(HELPERS[0][1], HELPERS[0][2]),
    'ci output: runNode() prints the step label and exit code, and keeps the output of a failing child in a file under RUNNER_TEMP/refresh-output':
      ciFailing(HELPERS[1][1], HELPERS[1][2]),
    'ci output: sh() keeps the output of a passing child in a file under RUNNER_TEMP/refresh-output and prints the label only':
      ciPassing(HELPERS[0][1], HELPERS[0][2]),
    'ci output: runNode() keeps the output of a passing child in a file under RUNNER_TEMP/refresh-output and prints the label only':
      ciPassing(HELPERS[1][1], HELPERS[1][2]),
    'outside CI: sh() prints the output of a failing child, with GITHUB_ACTIONS unset or false':
      outsideCiFailing(HELPERS[0][1], HELPERS[0][2]),
    'outside CI: runNode() prints the output of a failing child, with GITHUB_ACTIONS unset or false':
      outsideCiFailing(HELPERS[1][1], HELPERS[1][2]),
    'ci output: describeEndpoint(url) gives text with no host and no port in CI': inScratch(
      async (base) => {
        const text = endpointOf(base, true)
        for (const part of ['prod.example.internal', 'example.internal', '6543']) {
          need(!text.includes(part), `the text for CI holds "${part}": ${text}`)
        }
      }
    ),
    'ci output: describeEndpoint(url) gives host:port outside CI': inScratch(async (base) => {
      const text = endpointOf(base, false)
      need(text === 'prod.example.internal:6543', `got "${text}", wanted host:port`)
    }),
    'ci output: the dry run prints no host and no port in CI': inScratch(async (base) => {
      const runner = path.join(base, 'runner')
      fs.mkdirSync(runner)
      const env = childEnv(base, { GITHUB_ACTIONS: 'true', RUNNER_TEMP: runner })
      const r = runScript(DRY_ARGS, env, base)
      need(r.status === 0 && /dry run/.test(r.out), `the dry run did not finish: ${tail(r.out)}`)
      for (const part of ['staging.example.internal', 'prod.example.internal', '5499', '6543']) {
        need(!r.out.includes(part), `the dry run printed "${part}" in CI: ${tail(r.out)}`)
      }
    }),
    'ci output: the refusal for a target on the production host and port prints neither in CI':
      inScratch(async (base) => {
        const runner = path.join(base, 'runner')
        fs.mkdirSync(runner)
        const env = childEnv(base, {
          GITHUB_ACTIONS: 'true',
          RUNNER_TEMP: runner,
          PROD_READONLY_DATABASE_URL:
            'postgresql://ro:x@shared.example.internal:5488/prod_readonly',
        })
        const r = runScript(
          ['--url', 'postgresql://u:p@shared.example.internal:5488/staging', '--from', FAKE_SOURCE],
          env,
          base
        )
        need(r.status === 1, `the run ended with ${r.status}, not 1: ${tail(r.out)}`)
        need(
          r.out.includes('PROD_READONLY_DATABASE_URL'),
          `the run did not stop at the refusal for a shared host: ${tail(r.out)}`
        )
        for (const part of ['shared.example.internal', '5488']) {
          need(!r.out.includes(part), `the refusal printed "${part}" in CI: ${tail(r.out)}`)
        }
      }),
    'outside CI: the dry run prints the host and port of the target and of the source': inScratch(
      async (base) => {
        const r = runScript(DRY_ARGS, childEnv(base), base)
        need(r.status === 0, `the dry run ended with ${r.status}: ${tail(r.out)}`)
        for (const part of ['staging.example.internal:5499', 'prod.example.internal:6543']) {
          need(r.out.includes(part), `the dry run did not print "${part}": ${tail(r.out)}`)
        }
      }
    ),

    // ---- 1: in CI every child's output is kept, not printed ----
    'ci output: a failing psql prints its label and exit code, not its output, and keeps the output in a file under RUNNER_TEMP/refresh-output':
      ciKeepsOutput({ tools: { psql: PSQL_FAILS }, headline: 'psql failed running', code: 2 }),
    'ci output: a failing pg_restore in the clone of test_ci prints its label and exit code, not the row it names, and keeps the output in a file under RUNNER_TEMP/refresh-output':
      ciKeepsOutput({ tools: CLONE_TOOLS, headline: 'pg_restore into test_ci failed', code: 1 }),
    'ci output: a failing pg_dump in the clone of test_ci prints its label and exit code, not its output, and keeps the output in a file under RUNNER_TEMP/refresh-output':
      ciKeepsOutput({ tools: CLONE_DUMP_FAILS, headline: 'pg_dump of staging failed', code: 3 }),
    'ci output: a psql call that is allowed to fail (the template copy of test_ci) keeps its output in a file under RUNNER_TEMP/refresh-output and prints nothing of it':
      inScratch(async (base) => {
        keepsNote(cloneRunPasses(base), TEMPLATE_NOTE, 'the psql call that failed')
      }),
    'ci output: a pg_restore in the clone of test_ci that passes keeps its output in a file under RUNNER_TEMP/refresh-output and prints nothing of it':
      inScratch(async (base) => {
        keepsNote(cloneRunPasses(base), CLONE_RESTORE_NOTE, 'the pg_restore that passed')
      }),
    'ci output: a pg_dump in the clone of test_ci that passes keeps its standard error in a file under RUNNER_TEMP/refresh-output, prints nothing of it and keeps none of the dump':
      inScratch(async (base) => {
        const run = cloneRunPasses(base)
        keepsNote(run, CLONE_DUMP_NOTE, 'the pg_dump that passed')
        need(
          !run.r.out.includes(CLONE_DUMP_BODY),
          `the dump reached the printed output: ${tail(run.r.out)}`
        )
        const kept = [run.runner, path.join(base, 'tmp')]
          .flatMap((dir) => walkFiles(dir))
          .filter((f) => fs.readFileSync(f, 'utf8').includes(CLONE_DUMP_BODY))
        need(
          kept.length === 0,
          `the dump (the standard output of pg_dump) is kept in ${kept.join(', ')}`
        )
        need(
          fs.existsSync(run.restoreInput) &&
            fs.readFileSync(run.restoreInput, 'utf8') === CLONE_DUMP_BODY,
          'pg_restore was not given the dump on its standard input'
        )
      }),
    'ci output: a failing psql that reads a value (the check for staging_prev) keeps its output in a file and prints the label only':
      inScratch(async (base) => {
        const { r, runner } = fromRunWithFailingPsql(base, true)
        need(r.status === 1, `the run ended with ${r.status}, not 1: ${tail(r.out)}`)
        need(
          /psql failed running/.test(r.out),
          `the run did not stop at the psql call: ${tail(r.out)}`
        )
        need(EXIT_OF(2).test(r.out), `the output does not give the exit code 2: ${tail(r.out)}`)
        for (const part of [ROW, DB_HOST, '6543']) {
          need(
            !r.out.includes(part),
            `the output of psql reached the printed output ("${part}"): ${tail(r.out)}`
          )
        }
        need(
          keptUnderOutputDir(runner, heldRows(runner)),
          `no file under RUNNER_TEMP/${KEPT} holds the output of psql`
        )
      }),
    'ci output: a --from run whose pg_dump and psql calls pass goes on to pg_restore, prints nothing of a passing child and keeps the output of the psql calls in a file':
      inScratch(async (base) => {
        const runner = path.join(base, 'runner')
        fs.mkdirSync(runner, { recursive: true })
        const env = childEnv(base, {
          PAYOUT_ENCRYPTION_KEY: 'x',
          GITHUB_ACTIONS: 'true',
          RUNNER_TEMP: runner,
        })
        const NOTE = 'PASSING-PSQL-NOTE-3d90'
        putTool(base, 'pg_dump', PG_DUMP_WRITES_3_MIB)
        putTool(base, 'psql', `#!/bin/sh\necho "${NOTE}" >&2\nexit 0\n`)
        putTool(base, 'pg_restore', PG_RESTORE_FAILS)
        const r = runScript(['--url', FAKE_STAGING, '--from', FAKE_SOURCE, '--commit'], env, base)
        need(r.status === 1, `the run ended with ${r.status}, not 1: ${tail(r.out)}`)
        need(
          /pg_restore FAILED/.test(r.out),
          `the run did not reach the pg_restore step: ${tail(r.out)}`
        )
        need(EXIT_OF(1).test(r.out), `the output does not give the exit code 1: ${tail(r.out)}`)
        need(!r.out.includes(NOTE), `the output of a passing psql call was printed: ${tail(r.out)}`)
        need(
          !r.out.includes(ROW),
          `the output of the failing pg_restore was printed: ${tail(r.out)}`
        )
        const held = walkFiles(path.join(runner, KEPT)).filter((f) =>
          fs.readFileSync(f, 'utf8').includes(NOTE)
        )
        need(
          held.length > 0,
          `no file under RUNNER_TEMP/${KEPT} holds the output of a passing psql call`
        )
        const left = fs.readdirSync(env.TMPDIR)
        need(left.length === 0, `TMPDIR still holds ${left.join(', ')} after the run`)
      }),
    'ci output: the line that names the dump gives no size in CI': inScratch(async (base) => {
      const { r } = fromRunWithFailingPsql(base, true)
      need(/pg_dump ok/.test(r.out), `the run did not get past pg_dump: ${tail(r.out)}`)
      need(
        !/\bMi?B\b|\bbytes\b/.test(r.out),
        `the output holds the size of the dump: ${tail(r.out)}`
      )
    }),
    'outside CI: the line that names the dump gives its size, and a failing psql prints its output':
      inScratch(async (base) => {
        const { r } = fromRunWithFailingPsql(base, false)
        need(r.status === 1, `the run ended with ${r.status}, not 1: ${tail(r.out)}`)
        need(/DUMP_FILE=\S+ \(3\.0 MB\)/.test(r.out), `the dump line gives no size: ${tail(r.out)}`)
        need(
          r.out.includes(ROW),
          `the output of a failing psql is not printed outside CI: ${tail(r.out)}`
        )
      }),
    'outside CI: a failing psql prints its output': outsideCiPrints({
      tools: { psql: PSQL_FAILS },
      headline: 'psql failed running',
    }),
    'outside CI: a failing pg_restore in the clone of test_ci prints its output': outsideCiPrints({
      tools: CLONE_TOOLS,
      headline: 'pg_restore into test_ci failed',
    }),
    'ci output: a pg_dump in the clone of test_ci that fails after it wrote part of the dump prints none of that part, keeps none of it, and keeps its standard error':
      inScratch(async (base) => {
        const { r, runner } = testDbRun(base, cloneDumpFailsWith(PG_DUMP_PART_THEN_FAILS), true)
        need(r.status === 1, `the run ended with ${r.status}, not 1: ${tail(r.out)}`)
        need(
          r.out.includes('pg_dump of staging failed'),
          `the output does not name the failing step: ${tail(r.out)}`
        )
        need(EXIT_OF(3).test(r.out), `the output does not give the exit code 3: ${tail(r.out)}`)
        need(
          !r.out.includes(DUMP_PART),
          `the part of the dump reached the printed output: ${tail(r.out)}`
        )
        need(
          keptUnderOutputDir(runner, heldRows(runner)),
          `the standard error of the failing pg_dump is not kept under RUNNER_TEMP/${KEPT}`
        )
        const kept = [runner, path.join(base, 'tmp')]
          .flatMap((dir) => walkFiles(dir))
          .filter((f) => fs.readFileSync(f, 'utf8').includes(DUMP_PART))
        need(kept.length === 0, `the part of the dump is kept in ${kept.join(', ')}`)
      }),
    'outside CI: a pg_dump in the clone of test_ci that fails after it wrote part of the dump prints none of that part, with or without a note on its standard error':
      inScratch(async (base) => {
        for (const [what, tool, note] of [
          ['a note on standard error', PG_DUMP_PART_THEN_FAILS, true],
          ['no note on standard error', PG_DUMP_PART_THEN_FAILS_SILENT, false],
        ]) {
          const { r } = testDbRun(base, cloneDumpFailsWith(tool), false)
          need(r.status === 1, `${what}: the run ended with ${r.status}, not 1: ${tail(r.out)}`)
          need(
            r.out.includes('pg_dump of staging failed'),
            `${what}: the output does not name the failing step: ${tail(r.out)}`
          )
          need(
            !r.out.includes(DUMP_PART),
            `${what}: the part of the dump reached the printed output: ${tail(r.out)}`
          )
          need(
            r.out.includes(ROW) === note,
            `${what}: the standard error of the child is ${note ? 'not ' : ''}printed: ${tail(r.out)}`
          )
        }
      }),
    'outside CI: no refresh-output directory is made under TMPDIR or RUNNER_TEMP, after runs that pass and runs that fail':
      inScratch(async (base) => {
        const runner = path.join(base, 'runner')
        const tmp = path.join(base, 'tmp')
        const runs = [
          ['a clone of test_ci that passes', cloneToolsThatPass(), ['--test-db-only'], 0],
          [
            'a clone whose pg_dump fails',
            cloneDumpFailsWith(PG_DUMP_PART_THEN_FAILS),
            ['--test-db-only'],
            1,
          ],
          ['a clone whose pg_restore fails', CLONE_TOOLS, ['--test-db-only'], 1],
          ['a psql that fails', { psql: PSQL_FAILS }, ['--test-db-only'], 1],
          [
            'a --from run whose pg_dump passes and whose psql fails',
            { pg_dump: PG_DUMP_WRITES_3_MIB, psql: PSQL_FAILS },
            ['--from', FAKE_SOURCE],
            1,
          ],
        ]
        for (const [what, tools, mode, code] of runs) {
          for (const [when, extra] of [
            ['GITHUB_ACTIONS unset', {}],
            [
              'GITHUB_ACTIONS=false and RUNNER_TEMP set',
              { GITHUB_ACTIONS: 'false', RUNNER_TEMP: runner },
            ],
          ]) {
            fs.mkdirSync(runner, { recursive: true })
            const env = childEnv(base, { PAYOUT_ENCRYPTION_KEY: 'x', ...extra })
            for (const [name, body] of Object.entries(tools)) putTool(base, name, body)
            const r = runScript(['--url', FAKE_STAGING, ...mode, '--commit'], env, base)
            need(
              r.status === code,
              `${what}, ${when}: the run ended with ${r.status}, not ${code}: ${tail(r.out)}`
            )
            for (const dir of [tmp, runner]) {
              need(
                !fs.existsSync(path.join(dir, KEPT)),
                `${what}, ${when}: ${path.join(dir, KEPT)} was made outside CI`
              )
            }
          }
        }
      }),

    // ---- 2: a signal stops the run ----
    'main path: a SIGTERM to the script while pg_dump runs ends pg_dump, starts no later step, removes the own temp directory and exits 143':
      signalMainPath('SIGTERM', 143),
    'main path: a SIGINT to the script while pg_dump runs ends pg_dump, starts no later step, removes the own temp directory and exits 130':
      signalMainPath('SIGINT', 130),
    'main path: a SIGTERM to the script while pg_dump runs with --dump-out ends pg_dump, starts no later step, exits 143 and leaves the file --dump-out names':
      signalMainPath('SIGTERM', 143, { dumpOut: true }),

    // ---- 3: the source is read from the environment ----
    'from-env: the source is read from the named variable and handed to pg_dump': inScratch(
      async (base) => {
        const env = childEnv(base, { PAYOUT_ENCRYPTION_KEY: 'x', [SRC_NAME]: SRC_VALUE })
        const argsFile = path.join(base, 'pg_dump.args')
        putTool(
          base,
          'pg_dump',
          `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > ${JSON.stringify(argsFile)}\n` +
            `${FIND_DUMP_PATH}if [ -n "$out" ]; then printf "PGDMP stand-in\\n" > "$out"; fi\nexit 1\n`
        )
        const r = runScript(['--url', FAKE_STAGING, '--from-env', SRC_NAME, '--commit'], env, base)
        need(r.status === 1, `the run ended with ${r.status}, not 1: ${tail(r.out)}`)
        need(/pg_dump FAILED/.test(r.out), `the run did not reach the pg_dump step: ${tail(r.out)}`)
        const given = fs.existsSync(argsFile) ? fs.readFileSync(argsFile, 'utf8').split('\n') : []
        need(
          given.includes(SRC_VALUE),
          'pg_dump was not given the value of the variable as its source'
        )
        need(
          !r.out.includes('srcpass-4c1d'),
          `the output holds the password of the source: ${tail(r.out)}`
        )
        const left = fs.readdirSync(env.TMPDIR)
        need(left.length === 0, `TMPDIR still holds ${left.join(', ')} after the run`)
      }
    ),
    'from-env: --from-env together with --from is refused, naming --from-env and printing no value':
      refusalNames(['--from', FAKE_SOURCE, '--from-env', SRC_NAME], { [SRC_NAME]: SRC_VALUE }, [
        '--from-env',
      ]),
    'from-env: --from-env together with --dump is refused, naming --from-env': inScratch(
      async (base) => {
        const dump = path.join(base, 'prod.dump')
        fs.writeFileSync(dump, 'PGDMP pretend')
        const r = runScript(
          ['--url', FAKE_STAGING, '--dump', dump, '--from-env', SRC_NAME],
          childEnv(base, { [SRC_NAME]: SRC_VALUE }),
          base
        )
        need(r.status === 1, `the run ended with ${r.status}, not a refusal: ${tail(r.out)}`)
        need(r.out.includes('--from-env'), `the refusal does not name --from-env: ${tail(r.out)}`)
        need(
          !r.out.includes('srcpass-4c1d'),
          `the refusal prints a value of the source: ${tail(r.out)}`
        )
      }
    ),
    'from-env: --from-env together with --test-db-only is refused, naming --test-db-only':
      refusalNames(['--test-db-only', '--from-env', SRC_NAME], { [SRC_NAME]: SRC_VALUE }, [
        '--test-db-only',
      ]),
    'from-env: a variable that is not set is refused, and the refusal names the variable':
      refusalNames(['--from-env', SRC_NAME], {}, [SRC_NAME]),
    'from-env: a variable that is empty is refused, and the refusal names the variable':
      refusalNames(['--from-env', SRC_NAME], { [SRC_NAME]: '' }, [SRC_NAME]),
    'from-env: a value that is not a connection string is refused, naming the variable and not the value':
      refusalNames(['--from-env', SRC_NAME], { [SRC_NAME]: 'not-a-url-secret-4c1d' }, [SRC_NAME]),
    'from-env: a value with the scheme http: is refused before any child starts, naming the variable and holding no part of the value':
      refusesNonPostgres('--from-env', HTTP_VALUE, HTTP_PARTS),
    'from-env: a value with the scheme file: is refused before any child starts, naming the variable and holding no part of the value':
      refusesNonPostgres('--from-env', FILE_VALUE, FILE_PARTS),
    'from: a --from value with the scheme http: is refused before any child starts, naming --from and holding no part of the value':
      refusesNonPostgres('--from', HTTP_VALUE, HTTP_PARTS),
    'from: a --from value with the scheme file: is refused before any child starts, naming --from and holding no part of the value':
      refusesNonPostgres('--from', FILE_VALUE, FILE_PARTS),
    ...Object.fromEntries(
      ODD_SOURCES.flatMap(([what, value, parts]) => [
        [
          `from-env: a value with ${what} is refused before any child starts, naming the variable and holding no part of the value`,
          refusesNonPostgres('--from-env', value, parts),
        ],
        [
          `from: a --from value with ${what} is refused before any child starts, naming --from and holding no part of the value`,
          refusesNonPostgres('--from', value, parts),
        ],
      ])
    ),
    ...Object.fromEntries(
      ACCEPTED_SOURCES.flatMap(([what, value]) => [
        [
          `from-env: a value with ${what} is accepted and handed to pg_dump`,
          acceptsSource('--from-env', value),
        ],
        [
          `from: a --from value with ${what} is accepted and handed to pg_dump`,
          acceptsSource('--from', value),
        ],
      ])
    ),
    ...Object.fromEntries(
      FILTERED_SOURCES.flatMap(([what, value, parts]) =>
        [false, true].flatMap((ci) => [
          [
            `from-env: a value with ${what} is not in the output ${ci ? 'or the kept files, in CI,' : 'outside CI'} when pg_dump prints its arguments and fails`,
            filtersSource('--from-env', value, parts, ci),
          ],
          [
            `from: a --from value with ${what} is not in the output ${ci ? 'or the kept files, in CI,' : 'outside CI'} when pg_dump prints its arguments and fails`,
            filtersSource('--from', value, parts, ci),
          ],
        ])
      )
    ),
    'from-env: the dry run with --from-env prints the plan and no value of the source': inScratch(
      async (base) => {
        const r = runScript(
          ['--url', FAKE_STAGING, '--from-env', SRC_NAME],
          childEnv(base, { [SRC_NAME]: SRC_VALUE }),
          base
        )
        need(r.status === 0 && /dry run/.test(r.out), `the dry run did not finish: ${tail(r.out)}`)
        for (const part of ['srcpass-4c1d', 'srcuser']) {
          need(!r.out.includes(part), `the dry run prints "${part}": ${tail(r.out)}`)
        }
      }
    ),
  }

  // Entered only through `--self-test --case <name>` from the cases above, with
  // an environment the case built. Not part of the list the suite runs: a driver
  // may end the process (a signal, a refusal) and the case that spawned it
  // reads how it ended.
  const signalDriver = (sig) => async () => {
    await ownTempDir()(async (d) => {
      fs.writeFileSync(path.join(d, 'prod.dump'), 'PGDMP pretend')
      console.log(`own-dir ${d}`)
      process.kill(process.pid, sig)
      await new Promise((resolve) => setTimeout(resolve, 5000))
    })
    console.log('the run went on after the signal')
    process.exit(3)
  }
  const stepScript = () => {
    const f = process.env.STEP_SCRIPT
    if (!f) throw new Error('STEP_SCRIPT is not set')
    return f
  }
  const DRIVERS = {
    'driver: SIGINT inside the own temp directory run': signalDriver('SIGINT'),
    'driver: SIGTERM inside the own temp directory run': signalDriver('SIGTERM'),
    'driver: sh() runs the step script': async () => {
      await seam('sh', () => sh)(process.execPath, [stepScript()], 'step one')
    },
    'driver: runNode() runs the step script': async () => {
      await seam('runNode', () => runNode)(path.relative(API_DIR, stepScript()), [], {}, 'step two')
    },
    'driver: describeEndpoint of the URL in ENDPOINT_URL': () => {
      const f = seam('describeEndpoint', () => describeEndpoint)
      console.log(`endpoint=${f(new URL(process.env.ENDPOINT_URL))}`)
    },
  }

  const caseAt = process.argv.indexOf('--case')
  if (caseAt !== -1) {
    const name = process.argv[caseAt + 1]
    const table = Object.hasOwn(PURE, name) ? PURE : Object.hasOwn(DRIVERS, name) ? DRIVERS : null
    if (table === null) {
      console.error(`unknown --case ${JSON.stringify(name)}`)
      process.exit(2)
    }
    try {
      await table[name]()
    } catch (e) {
      console.error(`  case FAILED: ${name}\n    ${e?.message ?? e}`)
      process.exit(1)
    }
    console.log(`  case ok: ${name}`)
    process.exit(0)
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-staging-'))
  const REAL = path.join(dir, 'prod.dump')
  const EMPTY = path.join(dir, 'empty.dump')
  fs.writeFileSync(REAL, 'PGDMP pretend')
  fs.writeFileSync(EMPTY, '')
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }))

  const STAGING_URL = 'postgresql://u:p@staging.example.internal:5432/staging'
  const WRONG_DB_URL = 'postgresql://u:p@staging.example.internal:5432/not_staging'
  const PROD_URL = 'postgresql://ro:x@prod.example.internal:5432/prod_readonly'
  const SAME_HOST_AS_PROD_URL = 'postgresql://u:p@prod.example.internal:5432/staging'

  const BLANK = {
    STAGING_DATABASE_URL: '',
    PROD_READONLY_DATABASE_URL: '',
    PAYOUT_ENCRYPTION_KEY: '',
    PAYOUT_ENCRYPTION_KEY_ID: '',
  }

  await selfTest({
    script: new URL(import.meta.url).pathname,
    cases: [
      {
        name: 'dry run with a valid target and an existing dump prints the plan and touches nothing',
        args: ['--url', STAGING_URL, '--dump', REAL],
        env: BLANK,
        expect: 'pass',
        mustPrint: 'dry run',
      },
      {
        name: 'refuses without --url and without STAGING_DATABASE_URL',
        args: ['--dump', REAL],
        env: BLANK,
        expect: 'fail',
        mustPrint: 'STAGING_DATABASE_URL',
      },
      {
        name: 'refuses when the target database name is not exactly "staging"',
        args: ['--url', WRONG_DB_URL, '--dump', REAL],
        env: BLANK,
        expect: 'fail',
        mustPrint: 'not_staging',
      },
      {
        name: "refuses when the target host:port matches PROD_READONLY_DATABASE_URL's",
        args: ['--url', SAME_HOST_AS_PROD_URL, '--dump', REAL],
        env: { ...BLANK, PROD_READONLY_DATABASE_URL: PROD_URL },
        expect: 'fail',
        mustPrint: 'PROD_READONLY_DATABASE_URL',
      },
      {
        name: 'a different host alongside PROD_READONLY_DATABASE_URL is unaffected',
        args: ['--url', STAGING_URL, '--dump', REAL],
        env: { ...BLANK, PROD_READONLY_DATABASE_URL: PROD_URL },
        expect: 'pass',
        mustPrint: 'dry run',
      },
      {
        name: 'refuses without --dump or --from',
        args: ['--url', STAGING_URL],
        env: BLANK,
        expect: 'fail',
        mustPrint: '--dump',
      },
      {
        name: 'refuses when both --dump and --from are given',
        args: ['--url', STAGING_URL, '--dump', REAL, '--from', PROD_URL],
        env: BLANK,
        expect: 'fail',
        mustPrint: 'not both',
      },
      {
        name: 'refuses a --dump file that does not exist',
        args: ['--url', STAGING_URL, '--dump', path.join(dir, 'nope.dump')],
        env: BLANK,
        expect: 'fail',
        mustPrint: 'does not exist',
      },
      {
        name: 'refuses a zero-byte --dump file',
        args: ['--url', STAGING_URL, '--dump', EMPTY],
        env: BLANK,
        expect: 'fail',
        mustPrint: 'zero bytes',
      },
      {
        name: 'refuses --commit without PAYOUT_ENCRYPTION_KEY set',
        args: ['--url', STAGING_URL, '--dump', REAL, '--commit'],
        env: BLANK,
        expect: 'fail',
        mustPrint: 'PAYOUT_ENCRYPTION_KEY',
      },
      {
        name: '--test-db-only dry run rebuilds test_ci and touches nothing else',
        args: ['--url', STAGING_URL, '--test-db-only'],
        env: BLANK,
        expect: 'pass',
        mustPrint: 'test_ci',
      },
      {
        name: 'refuses --test-db-only together with --dump',
        args: ['--url', STAGING_URL, '--test-db-only', '--dump', REAL],
        env: BLANK,
        expect: 'fail',
        mustPrint: '--test-db-only',
      },
      {
        name: 'refuses --test-db-only together with --from',
        args: ['--url', STAGING_URL, '--test-db-only', '--from', PROD_URL],
        env: BLANK,
        expect: 'fail',
        mustPrint: '--test-db-only',
      },
      ...Object.keys(PURE).map((name) => ({
        name,
        args: ['--self-test', '--case', name],
        env: { ...BLANK, DATABASE_URL: '' },
        expect: 'pass',
        mustPrint: 'case ok',
      })),
    ],
  })
}

const argv = process.argv.slice(2)
const flag = (name) => {
  const i = argv.indexOf(name)
  return i === -1 ? undefined : argv[i + 1]
}
const has = (name) => argv.includes(name)

const COMMIT = has('--commit')
const DROP_PREVIOUS = has('--drop-previous')
const TEST_DB_ONLY = has('--test-db-only')
const DUMP = flag('--dump')
let FROM = flag('--from')
// --from-env <NAME> reads the source connection string from the variable NAME,
// so the string is on no command line.
const FROM_ENV = has('--from-env')
const DUMP_OUT = flag('--dump-out')
const PG_BIN = process.env.PG_BIN ?? '/usr/lib/postgresql/16/bin'

// A dump named by --dump-out is kept, so it must not land where git can see it.
// Checked before the target is read and before any child process starts.
if (DUMP_OUT !== undefined) {
  try {
    assertDumpOutOutsideWorkTree(DUMP_OUT, WORK_TREE_ROOT)
  } catch (e) {
    die(e.message)
  }
}

const targetRaw = flag('--url') ?? process.env.STAGING_DATABASE_URL
if (!targetRaw) {
  die(
    'refusing to run without a target.\n' +
      'Pass --url <connection string>, or set STAGING_DATABASE_URL. This script ' +
      'will not guess which database "staging" is.'
  )
}

let targetUrl
try {
  targetUrl = new URL(targetRaw)
} catch {
  die('the target is not a valid connection string (could not parse as a URL)')
}

const targetDb = dbNameOf(targetUrl)
if (targetDb !== 'staging') {
  die(
    `refusing: the target database is "${targetDb}", not "staging".\n` +
      'This script only ever refreshes a database literally named "staging" - ' +
      'there is no flag to widen that.'
  )
}

const prodRaw = process.env.PROD_READONLY_DATABASE_URL
if (prodRaw) {
  let prodUrl
  try {
    prodUrl = new URL(prodRaw)
  } catch {
    prodUrl = null
  }
  if (prodUrl && hostPort(prodUrl) === hostPort(targetUrl)) {
    die(
      `refusing: the target's host:port (${describeEndpoint(targetUrl)}) matches ` +
        "PROD_READONLY_DATABASE_URL's host:port.\n" +
        'That looks like a production connection string reached this script as ' +
        'the staging target. Refusing rather than restoring, resetting or ' +
        'migrating anything there.'
    )
  }
}

if (TEST_DB_ONLY && (DUMP || FROM || FROM_ENV)) {
  die(
    '--test-db-only does not take --dump, --from or --from-env.\n' +
      'It rebuilds test_ci from whatever staging holds right now - nothing is ' +
      'restored, reset or migrated in this mode.'
  )
}

if (!TEST_DB_ONLY) {
  if (DUMP && FROM) {
    die('pass --dump <file> or --from <read-only url>, not both.')
  }
  if (FROM_ENV && FROM) {
    die('pass --from <read-only url> or --from-env <NAME>, not both.')
  }
  if (FROM_ENV && DUMP) {
    die('pass --dump <file> or --from-env <NAME>, not both.')
  }
  if (!DUMP && !FROM && !FROM_ENV) {
    die(
      'refusing without a source.\n' +
        'Pass --dump <file> (an existing custom-format dump), --from <read-only ' +
        'url> or --from-env <NAME> to pg_dump one first.'
    )
  }
}

let dumpFile = DUMP
if (DUMP) {
  const stat = fs.existsSync(DUMP) ? fs.statSync(DUMP) : null
  if (!stat || !stat.isFile()) die(`--dump ${DUMP} does not exist as a file.`)
  if (stat.size === 0) die(`--dump ${DUMP} is zero bytes. That is not a dump.`)
}
// A source is a Postgres URL in the form the tools read: it starts with postgres:// or
// postgresql:// in lower case, and then holds 1 to 2,040 printable ASCII characters, none of
// them a space, ', " or a back slash (a real connection string writes any other character
// percent-encoded). The output filter covers every value this accepts in full. A refusal
// names the flag or the variable and never any part of the value.
const isPostgresUrl = (v) =>
  /^postgres(?:ql)?:\/\/[\x21\x23-\x26\x28-\x5b\x5d-\x7e]{1,2040}$/.test(v)
if (FROM) {
  if (!isPostgresUrl(FROM)) {
    die(
      '--from is not a Postgres URL (lower-case postgres: or postgresql:, then 1 to 2040 printable ASCII characters with no space, quote or back slash)'
    )
  }
  try {
    new URL(FROM)
  } catch {
    die('--from is not a valid connection string (could not parse as a URL)')
  }
}
if (FROM_ENV) {
  const name = flag('--from-env')
  if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    die('--from-env needs the name of an environment variable.')
  }
  const value = process.env[name]
  if (!value) die(`--from-env ${name}: the variable is not set, or it is empty.`)
  if (!isPostgresUrl(value)) {
    die(
      `--from-env ${name}: the variable is not a Postgres URL (lower-case postgres: or postgresql:, then 1 to 2040 printable ASCII characters with no space, quote or back slash).`
    )
  }
  try {
    new URL(value)
  } catch {
    // The refusal names the variable and prints nothing of its value.
    die(
      `--from-env ${name}: the variable does not hold a connection string (could not parse as a URL).`
    )
  }
  FROM = value
}

if (COMMIT && !TEST_DB_ONLY && !process.env.PAYOUT_ENCRYPTION_KEY) {
  die(
    'refusing --commit without PAYOUT_ENCRYPTION_KEY set.\n' +
      'The chain ends by sealing payout bank numbers in payments.details; a run ' +
      'that cannot do that should not reach the swap at all. Generate or supply ' +
      'the staging key before retrying.'
  )
}

log(`target: staging @ ${describeEndpoint(targetUrl)}`)
if (!TEST_DB_ONLY) {
  log(
    `source: ${DUMP ? `existing dump ${DUMP}` : `pg_dump from ${describeEndpoint(new URL(FROM))}`}`
  )
}
log(
  `mode:   ${COMMIT ? 'COMMIT' : 'dry run (pass --commit to act)'}${TEST_DB_ONLY ? ', test-db-only' : ''}`
)

if (!COMMIT) {
  if (TEST_DB_ONLY) {
    log(
      'dry run: would rebuild test_ci from the current staging (terminate backends, ' +
        'drop test_ci if it exists, then CREATE DATABASE test_ci TEMPLATE staging, ' +
        'falling back to a pg_dump | pg_restore clone if the template copy cannot ' +
        'proceed). staging itself is left untouched. Re-run with --commit to act.'
    )
  } else {
    log('dry run: would create staging_next, restore the dump into it, run')
    log('  reset-january + migrate + verify:genesis + verify:backfill +')
    log('  audit:coverage + validate:wire + encrypt:payouts --commit/--verify')
    log('  against staging_next, and only on success rename staging -> staging_prev')
    log(
      `  and staging_next -> staging${DROP_PREVIOUS ? ', then drop staging_prev' : ' (keeping staging_prev for one cycle)'}, ` +
        'then rebuild test_ci from the new staging.'
    )
    log('Nothing was touched. Re-run with --commit to act.')
  }
  process.exit(0)
}

const adminUrl = withDb(targetUrl, 'postgres')
const stagingUrl = withDb(targetUrl, 'staging')
const stagingNextUrl = withDb(targetUrl, 'staging_next')
const testCiUrl = withDb(targetUrl, 'test_ci')

// One psql call. In CI the output of a call that worked is kept in a file, as
// the output of every other child is; a call that failed is kept by failureText.
async function psql(flags, sql) {
  const r = await runChild(path.join(PG_BIN, 'psql'), [
    ...flags,
    '-v',
    'ON_ERROR_STOP=1',
    '-d',
    adminUrl,
    '-c',
    sql,
  ])
  if (r.status === 0 && inCi()) keepStepOutput('psql', r.stdout, r.stderr)
  return r
}

async function psqlRun(sql) {
  const r = await psql([], sql)
  if (r.status !== 0) die(failureText(`psql failed running: ${sql}`, r))
}

async function psqlTry(sql) {
  const r = await psql([], sql)
  if (r.status !== 0 && inCi()) keepStepOutput('psql', r.stdout, r.stderr)
  return r.status === 0
}

async function psqlQuery(sql) {
  const r = await psql(['-t', '-A'], sql)
  if (r.status !== 0) die(failureText(`psql failed running: ${sql}`, r))
  return textOf(r.stdout).trim()
}

const dbExists = async (name) => {
  assertScoped(name)
  return (await psqlQuery(`SELECT 1 FROM pg_database WHERE datname = '${name}'`)) === '1'
}
const terminateBackends = async (name) => {
  assertScoped(name)
  await psqlRun(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${name}' AND pid <> pg_backend_pid()`
  )
}
const dropDatabase = async (name) => {
  assertScoped(name)
  await terminateBackends(name)
  await psqlRun(`DROP DATABASE "${name}"`)
}
const dropDatabaseIfExists = async (name) => {
  assertScoped(name)
  await terminateBackends(name)
  await psqlRun(`DROP DATABASE IF EXISTS "${name}"`)
}

async function rebuildTestCi() {
  assertScoped('test_ci')
  assertScoped('staging')
  log('rebuilding test_ci from staging')
  await dropDatabaseIfExists('test_ci')
  await terminateBackends('staging')
  const created = await psqlTry('CREATE DATABASE "test_ci" TEMPLATE "staging"')
  if (created) {
    log('test_ci created from staging via CREATE DATABASE ... TEMPLATE')
  } else {
    log(
      'CREATE DATABASE ... TEMPLATE did not succeed; cloning test_ci via pg_dump | pg_restore of staging instead'
    )
    await psqlRun('CREATE DATABASE "test_ci"')
    const dump = await runChild(path.join(PG_BIN, 'pg_dump'), [
      '-Fc',
      '--no-owner',
      '--no-privileges',
      '-d',
      stagingUrl,
    ])
    if (dump.status !== 0) {
      die(
        failureText(
          'pg_dump of staging failed:',
          { status: dump.status, error: dump.error, stderr: dump.stderr },
          ' '
        )
      )
    }
    // The standard output of this child is the dump: only its standard error is kept.
    if (inCi()) keepStepOutput('pg_dump of staging', undefined, dump.stderr)
    const restore = await runChild(
      path.join(PG_BIN, 'pg_restore'),
      ['--no-owner', '--no-privileges', '-d', testCiUrl],
      { input: dump.stdout }
    )
    if (restore.status !== 0) {
      die(
        failureText(
          'pg_restore into test_ci failed:',
          { status: restore.status, error: restore.error, stderr: restore.stderr },
          ' '
        )
      )
    }
    if (inCi()) keepStepOutput('pg_restore into test_ci', restore.stdout, restore.stderr)
  }
  log('test_ci rebuilt')
}

log('--- staging refresh starting ---')

if (TEST_DB_ONLY) {
  await whileHoldingSignals(rebuildTestCi)
  log('--- test_ci rebuild complete ---')
  process.exit(0)
}

// ownDir is the directory withOwnTempDir made for a --from run with no
// --dump-out; it is undefined otherwise (--dump names an existing file and
// --dump-out names a file that is kept).
async function refreshStaging(ownDir) {
  if (FROM) {
    dumpFile = DUMP_OUT ?? path.join(ownDir, 'prod.dump')
    log(`dumping from the read-only source into ${dumpFile}`)
    await sh(
      path.join(PG_BIN, 'pg_dump'),
      ['-Fc', '--no-owner', '--no-privileges', '-f', dumpFile, FROM],
      'pg_dump'
    )
    const stat = fs.statSync(dumpFile)
    if (stat.size === 0) die(`pg_dump produced a zero-byte file at ${dumpFile}`)
    // The log of a public repository holds no size: in CI the line names the file only.
    log(`DUMP_FILE=${dumpFile}${inCi() ? '' : ` (${(stat.size / 1048576).toFixed(1)} MB)`}`)
  }

  if (await dbExists('staging_prev')) {
    log('dropping staging_prev left over from the last cycle (kept for one cycle by default)')
    await dropDatabase('staging_prev')
  }
  if (await dbExists('staging_next')) {
    log('dropping staging_next left over from a previous incomplete run')
    await dropDatabase('staging_next')
  }

  log('creating staging_next')
  assertScoped('staging_next')
  await psqlRun('CREATE DATABASE "staging_next"')

  log('restoring the dump into staging_next')
  await sh(
    path.join(PG_BIN, 'pg_restore'),
    ['--no-owner', '--no-privileges', '-j', '3', '-d', stagingNextUrl, dumpFile],
    'pg_restore'
  )

  await runNode(
    'scripts/reset-january.ts',
    ['--database', 'staging_next', '--url', stagingNextUrl, '--dump', dumpFile, '--commit'],
    {},
    'reset-january'
  )

  await runNode(
    'scripts/migrate.mjs',
    [],
    { DATABASE_URL: stagingNextUrl, MIGRATE_ALLOW_DB: 'staging_next' },
    'migrate'
  )

  for (const [script, label] of [
    ['scripts/verify-genesis.mjs', 'verify:genesis'],
    ['scripts/verify-backfill.mjs', 'verify:backfill'],
    ['scripts/audit-coverage.mjs', 'audit:coverage'],
    ['scripts/validate-wire.ts', 'validate:wire'],
  ]) {
    await runNode(script, [], { DATABASE_URL: stagingNextUrl, TZ: 'UTC' }, label)
  }

  await runNode(
    'scripts/encrypt-payout-details.ts',
    ['--commit'],
    {
      DATABASE_URL: stagingNextUrl,
      TZ: 'UTC',
      PAYOUT_ENCRYPTION_KEY: process.env.PAYOUT_ENCRYPTION_KEY,
      PAYOUT_ENCRYPTION_KEY_ID: process.env.PAYOUT_ENCRYPTION_KEY_ID,
    },
    'encrypt:payouts --commit'
  )
  await runNode(
    'scripts/encrypt-payout-details.ts',
    ['--verify'],
    {
      DATABASE_URL: stagingNextUrl,
      TZ: 'UTC',
      PAYOUT_ENCRYPTION_KEY: process.env.PAYOUT_ENCRYPTION_KEY,
      PAYOUT_ENCRYPTION_KEY_ID: process.env.PAYOUT_ENCRYPTION_KEY_ID,
    },
    'encrypt:payouts --verify'
  )

  log('every step against staging_next succeeded - swapping it into place')
  assertScoped('staging')
  await terminateBackends('staging')
  await psqlRun('ALTER DATABASE "staging" RENAME TO "staging_prev"')
  await terminateBackends('staging_next')
  await psqlRun('ALTER DATABASE "staging_next" RENAME TO "staging"')
  log('staging_next is now staging; the previous staging is staging_prev')

  await rebuildTestCi()

  if (DROP_PREVIOUS) {
    log('dropping staging_prev (--drop-previous was passed)')
    await dropDatabase('staging_prev')
  } else {
    log(
      'keeping staging_prev for one cycle - the next run drops it before building the next staging_next'
    )
  }

  log('--- staging refresh complete ---')
}

// The signal listeners are held for the whole run, so a SIGINT or a SIGTERM ends
// the running child and starts no later step. The own temp directory run holds
// them too, and removes its directory.
await whileHoldingSignals(() =>
  FROM && DUMP_OUT === undefined ? withOwnTempDir(refreshStaging) : refreshStaging()
)
