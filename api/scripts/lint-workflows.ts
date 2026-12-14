// lint:workflows - the rules the files under .github/workflows/ and
// .github/actions/ keep (docs/waves/ci-hardening.md, section E).
//
// The repository is public, so a workflow file is read, forked and triggered by
// people we do not know, and every Actions log can be downloaded. Each rule
// below names what the file must hold:
//
//   pinned-uses            a non-local `uses:` ends in @<40 hex commit id>
//   known-actions          `uses` names actions/checkout, actions/setup-node,
//                          pnpm/action-setup or a local ./.github/actions/ path (and,
//                          at job level, a local ./.github/workflows/ workflow)
//   known-triggers         `on` holds only push, pull_request, workflow_run,
//                          workflow_dispatch and schedule
//   pinned-cli             a global npm install (npm i -g, npm install --global,
//                          npm --global install) names an exact @x.y.z
//   pinned-tools           npx, pnpm dlx, yarn dlx, pnpm add -g and yarn global add
//                          name an exact @x.y.z; a download is never piped into a shell
//   permissions            a workflow has a top-level `permissions:` block
//   no-persisted-token     actions/checkout has the line `persist-credentials: false` directly
//                          under the `with` block of the step itself: the key plain and in
//                          lower case, the value false in lower case and not quoted. Under
//                          `env`, one level deeper, in a one-line `with`, or in another
//                          spelling, the step is reported
//   pr-no-secrets          a pull_request workflow reads no secret (secrets.NAME in an
//                          expression; any other use of the word `secrets` in an expression
//                          reads every secret; secrets: inherit) and calls no railway-env
//                          action. An expression is a ${{ }} or an `if` value written
//                          without the braces
//   workflow-run-own-push  in a workflow_run workflow, every job that reads a secret
//                          (a workflow-level secret counts for every job), checks out
//                          a workflow_run.head_* ref (read without case, white space
//                          around a dot changes nothing), checks out a `ref` whose
//                          expression reads a context other than github (env, steps, needs,
//                          inputs, vars, matrix) or a `repository` that holds any
//                          expression, or downloads the triggering run's
//                          artifacts has a job `if`. The `if` is read as its top-level
//                          || branches; each branch holds the event, the repository and
//                          the conclusion terms joined by &&, or the dispatch term
//   unsound-if             an `if` is a bare expression or exactly one ${{ }} with
//                          nothing outside it; as a block scalar it is >- or |-
//   no-dump-artifact       where pg_dump, uat:refresh, refresh:staging or
//                          refresh-staging.mjs runs: no upload-artifact, no
//                          actions/cache step that saves, no `gh release upload` or
//                          `create`; no artifact or cache path ending in .dump; and only
//                          the step that makes the dump and the `if: always()` step that
//                          removes it with rm name DUMP_FILE or a .dump path; and in a
//                          job that reads secrets.PROD_READONLY_DATABASE_URL (by name, as
//                          every secret, inherited, or in the workflow-level env) no known
//                          action sets a `cache` input (a `cache` key, or a
//                          `cache` key inside a one-line `with: { ... }`; an input name is
//                          compared without case, so `CACHE` and `Cache` are `cache`)
//   default-branch-secrets a workflow_dispatch workflow that reads
//                          secrets.PROD_READONLY_DATABASE_URL (by name, as every secret,
//                          inherited, or in the workflow-level env)
//                          guards every job that reads it with `github.ref ==
//                          'refs/heads/master'` joined to the rest of the `if` by &&
//                          (no top-level ||, no always(), no cancelled())
//   no-pr-target           no pull_request_target trigger
//   pr-read-only           a workflow that a pull_request starts holds no write
//                          scope and no write-all, at the top level or in a job
//   job-timeout            every job has timeout-minutes (a job that calls another workflow
//                          with a job-level `uses` needs none of its own)
//   no-secret-argument     a run line passes no $NAME_URL variable and no secrets
//                          expression as an argument (the tool reads a name instead:
//                          --from-env NAME); [, [[, test, echo and printf are not judged
//   no-event-in-run        a run text holds no ${{ github.event... }}, no
//                          ${{ github.head_ref }} and no expression that reads a context other
//                          than github, runner and secrets, in a comment line and after a # too
//                          (GitHub puts the value into the text before the shell starts); the
//                          value goes through an env name and the text reads "$NAME". Outside a
//                          quoted string, a word that does not stand after a dot is a function
//                          name (a ( follows it), a literal (true, false, null, a number) or a
//                          context, and every such context counts with or without a name after
//                          it (`toJSON(env)`, `contains(toJSON(needs), 1)`). The text after a
//                          ` #` on a plain one-line `run:` value is a YAML comment and is not
//                          read. A context name is read without case, and white space around a
//                          dot changes nothing (`github . EVENT` is `github.event`)
//   plain-yaml             the file holds only forms the reader follows: printable ASCII,
//                          plain-name keys, no tag, anchor, alias, merge key or explicit key,
//                          no index [ in an expression, space indentation, one document
//                          (below)
//
// The YAML is read line by line, not parsed: no YAML library resolves from
// api/ (`yaml` and `js-yaml` exist in the workspace only as another package's
// dependency, and adding one is out of scope). The reader understands what a
// workflow file is made of - comments, block scalars (`run: |`), the top-level
// keys, the `on:` forms, jobs, steps and a job's `if:` - and nothing more. It
// refuses (plain-yaml) a file that holds a form it does not follow, and it follows only
// these forms. A line of structure is a line that is not blank, not a comment and not the
// body of a block scalar.
//   - A file holds only printable ASCII: the characters U+0020 to U+007E, the line feed, a
//     carriage return directly before a line feed, and a tab (see indentation below). Any
//     other character anywhere in the file, in a comment and in the body of a block scalar
//     too, is refused on the line where it stands.
//   - A key starts with a letter or _; letters, digits, _ and - follow. It is written plain.
//     Any other key text is refused, on a line of structure and inside a one-line flow value:
//     a key that starts with a digit, - or ., one that holds a ., one in quotes, a tag, an
//     anchor or a ? before the name, white space inside the name, a merge key (<<). One
//     pattern says what a key is for the reader and for this check. The search for an input
//     that must be absent (`cache`) looks at more than that: a quoted key counts there too.
//   - There is no explicit key or value: a line of structure that is ? or : or starts with
//     `? ` or `: `, also after a list dash, is refused.
//   - There is no tag: a value or a list item that starts with `!` is refused, and so is a
//     `!` where a key, a value or an item starts inside a one-line flow value. A `!` inside a
//     quoted string, inside ${{ }} or in the body of a block scalar is not a tag.
//   - There is no anchor and no alias (&name, *name at the start of a node).
//   - A flow sequence or flow mapping closes on the line it opens on, and a flow value
//     stands on the line of its key or its dash: a line of structure that starts with `{` or
//     `[`, a line that holds only `-` (a comment after it changes nothing), a flow mapping as a
//     list item (`- {uses: x}`), and a flow mapping or flow sequence as the value of `jobs`,
//     of a job id or of `steps` are refused. One that closes on its line stays allowed as the
//     value of any other key (`with: { a: b }`, `branches: [dev]`).
//   - A line of structure holds no back slash beside a double quote: a line that holds both a
//     `"` and a `\` is refused, wherever the two stand on it (a value, a list item, an item of
//     a one-line flow value, a key, a comment at the end of the line, a plain one-line `run`
//     value). A YAML reader decodes an escape and this reader does not. A line with only one
//     of the two, a comment line and the body of a block scalar are read as they stand.
//   - A quoted value closes on its line: a value of a key or of a list item that starts with
//     `"` or `'` ends with the same quote on that line, with only white space and a comment
//     after it (a pair `''` inside single quotes is text). A one-line flow value holds an even
//     count of `"` and an even count of `'`, each count taking every such character.
//   - An input name under the `with` of a step, in a block or in a one-line `with`, holds no
//     upper-case letter, and an input of a checkout is not a block scalar (`ref: |`).
//   - An event name under `on` holds no upper-case letter, in a key, a list item, an item of
//     a one-line list and a lone value.
//   - A value starts on the line of its key (or of its dash) and ends there. A key with no
//     value on its line, whose next line of content is deeper and is neither a key line nor a
//     list item (a plain or a quoted value, a block header alone on its line), is refused. So
//     is a key or a list item with a plain or a quoted value whose next line of content is
//     deeper (a continuation line). A blank line and a comment line are not content. The body
//     of a block scalar whose header stands on the line of its key is text, not content.
//   - A ${{ expression is read to its closing }}, and the }} stands on the line where the
//     ${{ opens. Only the `if` of a job and the `if` of a step may hold one expression over
//     several lines, as a block scalar; a key named `if` in any other place is an ordinary
//     key. A single-quoted string inside the expression is skipped when the }} is looked
//     for ('' in a string is one quote), so a }, a { or a }} inside a string does not end
//     the expression.
//   - An expression, and the `if` of a job or of a step written without the braces, holds
//     no [ and no back slash outside a quoted string: a name is written with dots
//     (`github.event.name`), never as an index, and the expression language has no back
//     slash there (a back slash inside a quoted string is text, and one in a block body
//     outside every expression is not read). A context is followed by a name: outside a
//     quoted string, a * directly after a dot (`github.*`, `secrets.*`), a . or [ directly
//     after a ) (a part of a function result) and the word github or secrets with no dot and
//     name after it (`toJSON(github)`, `toJSON(secrets)`) are refused. White space changes
//     nothing. `secrets.*` and the bare word secrets still count as every secret.
//   - Indentation is spaces: a line of structure whose leading white space holds a tab is
//     refused. The body of a block scalar is not structure, and a tab after the first
//     character that is not white space changes nothing.
//   - A document marker `---` is allowed only as the first line of structure, alone on its
//     line (a comment may follow it). A `---` with a value, a `---` after the first line of
//     structure and a `...` line are refused, so a file holds one document.
//
// One finding per line: <file>:<line> <rule> <what is required>. Exit 1 when
// there is any finding.
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.env.LINT_WORKFLOWS_ROOT
  ? path.resolve(process.env.LINT_WORKFLOWS_ROOT)
  : path.resolve(import.meta.dirname, '..', '..')

const RULES = [
  'pinned-uses',
  'pinned-cli',
  'permissions',
  'no-persisted-token',
  'pr-no-secrets',
  'workflow-run-own-push',
  'no-dump-artifact',
  'default-branch-secrets',
  'no-pr-target',
  'pr-read-only',
  'job-timeout',
  'no-secret-argument',
  'unsound-if',
  'known-triggers',
  'known-actions',
  'no-event-in-run',
  'pinned-tools',
  'plain-yaml',
] as const
type Rule = (typeof RULES)[number]
type Kind = 'workflow' | 'action'
type Finding = { file: string; line: number; rule: Rule; what: string }

// ---- the line reader -------------------------------------------------------

// A structural line (comment stripped, trimmed) or a line of a block scalar's
// body (raw, trimmed, `block` true, `owner` the key that holds it, `head` the index of the
// line that holds it; -1 on a structural line). `tabbed` is true when the leading white
// space of a structural line holds a tab. `quoteEscape` is true when the whole line (a comment
// at its end too) holds both a double quote and a back slash.
type Ln = {
  n: number
  indent: number
  text: string
  block: boolean
  owner: string | null
  head: number
  tabbed: boolean
  quoteEscape: boolean
}
type Kv = { key: string; value: string; col: number }

function stripComment(s: string): string {
  let q: string | null = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (q) {
      if (q === '"' && c === '\\') {
        i += 1
        continue
      }
      if (c === q) {
        if (q === "'" && s[i + 1] === "'") {
          i += 1
          continue
        }
        q = null
      }
      continue
    }
    if ((c === '"' || c === "'") && (i === 0 || /[\s[{,:]/.test(s[i - 1]!))) {
      q = c
      continue
    }
    if (c === '#' && (i === 0 || /\s/.test(s[i - 1]!))) return s.slice(0, i)
  }
  return s
}

// A key starts with a letter or _; letters, digits, _ and - follow. It is written plain.
// The reader (KV, BLOCK_START, job ids, the triggers) and the check of key text (PLAIN_KEY)
// all use this one pattern, so a line is a key for the reader or for none of them.
const KEY_NAME = String.raw`[A-Za-z_][A-Za-z0-9_-]*`
const PLAIN_KEY = new RegExp(`^${KEY_NAME}$`)
const KV = new RegExp(String.raw`^((?:-\s+)*)(${KEY_NAME})\s*:(?:\s+(.*))?$`)
const JOB_HEAD = new RegExp(String.raw`^${KEY_NAME}\s*:$`)
const BLOCK_START = new RegExp(
  String.raw`^(?:-\s+)*(?:${KEY_NAME}\s*:\s+)?[|>](?:[1-9][+-]?|[+-][1-9]?)?$`
)
const BLOCK_INDICATOR = /^[|>](?:[1-9][+-]?|[+-][1-9]?)?$/

function kv(l: Ln): Kv | null {
  if (l.block) return null
  const m = KV.exec(l.text)
  if (!m) return null
  return { key: m[2]!, value: (m[3] ?? '').trim(), col: l.indent + m[1]!.length }
}

const unq = (v: string): string => {
  const t = v.trim()
  return /^(["']).*\1$/.test(t) ? t.slice(1, -1) : t
}

// The lines that hold a character the reader does not follow: any character outside U+0020
// to U+007E, except a line feed, a carriage return directly before a line feed, and a tab
// (a tab in the leading white space is judged by readLines). The line numbers count line
// feeds, as readLines does.
function oddCharacterLines(src: string): number[] {
  const out: number[] = []
  let n = 1
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!
    if (c === '\n') n += 1
    else if (c === '\t' || (c === '\r' && src[i + 1] === '\n') || (c >= ' ' && c <= '~')) continue
    else if (out[out.length - 1] !== n) out.push(n)
  }
  return out
}

function readLines(src: string): Ln[] {
  const out: Ln[] = []
  const raw = src.split(/\r?\n/)
  let blockCol = -1
  let owner: string | null = null
  let head = -1
  let marked = false
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i]!
    const trimmed = line.trim()
    const indent = line.length - line.trimStart().length
    if (blockCol >= 0) {
      if (trimmed === '') continue
      if (indent > blockCol) {
        out.push({
          n: i + 1,
          indent,
          text: trimmed,
          block: true,
          owner,
          head,
          tabbed: false,
          quoteEscape: false,
        })
        continue
      }
      blockCol = -1
      owner = null
      head = -1
    }
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const text = stripComment(line).trim()
    if (text === '') continue
    // The document marker, alone on the first line of structure, is not structure.
    if (text === '---' && out.length === 0 && !marked) {
      marked = true
      continue
    }
    const ln: Ln = {
      n: i + 1,
      indent,
      text,
      block: false,
      owner: null,
      head: -1,
      tabbed: line.slice(0, indent).includes('\t'),
      quoteEscape: line.includes('"') && line.includes('\\'),
    }
    out.push(ln)
    if (BLOCK_START.test(text)) {
      const k = kv(ln)
      blockCol = k ? k.col : indent
      owner = k ? k.key : null
      head = out.length - 1
    }
  }
  return out
}

// ---- the shape of a workflow ----------------------------------------------

// The triggers a workflow names, each with the line it is named on.
function triggersOf(L: Ln[]): Map<string, number> {
  const t = new Map<string, number>()
  const i = L.findIndex((l) => !l.block && l.indent === 0 && /^on\s*:/.test(l.text))
  if (i < 0) return t
  const at = L[i]!.n
  const v = L[i]!.text.replace(/^on\s*:\s*/, '')
  if (v) {
    if (v.startsWith('[')) {
      for (const p of v.slice(1, v.lastIndexOf(']')).split(',')) {
        if (unq(p) !== '') t.set(unq(p), at)
      }
    } else if (v.startsWith('{')) {
      for (const m of v.matchAll(/(?:^|[{,])\s*([A-Za-z_]+)\s*:/g)) t.set(m[1]!, at)
    } else {
      t.set(unq(v), at)
    }
    return t
  }
  let childIndent = -1
  for (let j = i + 1; j < L.length; j++) {
    const l = L[j]!
    if (l.block) continue
    if (l.indent === 0 && !l.text.startsWith('- ')) break
    if (childIndent < 0) childIndent = l.indent
    if (l.indent !== childIndent) continue
    // A child of `on` is a list item (`- name`, the name plain or quoted) or a plain key
    // (`name:`). The name is letters and _ ([A-Za-z_]+), the form of a trigger name; an
    // upper-case letter is read here and reported as plain-yaml with the name. It is not the
    // key pattern (KEY_NAME) used elsewhere: text of any other form is not read here.
    const m = /^(?:-\s+(["']?)([A-Za-z_]+)\1\s*$|(?:-\s+)?([A-Za-z_]+)\s*:)/.exec(l.text)
    if (m) t.set(m[2] ?? m[3]!, l.n)
  }
  return t
}

type Job = { id: string; head: number; to: number; col: number }

function jobsOf(L: Ln[]): Job[] {
  const j = L.findIndex((l) => {
    const k = kv(l)
    return l.indent === 0 && k !== null && k.key === 'jobs' && k.value === ''
  })
  if (j < 0) return []
  let end = L.length
  for (let i = j + 1; i < L.length; i++) {
    const l = L[i]!
    if (!l.block && l.indent === 0 && !l.text.startsWith('- ')) {
      end = i
      break
    }
  }
  const first = L.slice(j + 1, end).find((l) => !l.block)
  if (!first) return []
  const heads: number[] = []
  for (let i = j + 1; i < end; i++) {
    const l = L[i]!
    if (!l.block && l.indent === first.indent && JOB_HEAD.test(l.text)) {
      heads.push(i)
    }
  }
  return heads.map((h, n) => {
    const to = n + 1 < heads.length ? heads[n + 1]! : end
    const inner = L.slice(h + 1, to).find((l) => !l.block)
    return {
      id: L[h]!.text.slice(0, -1).trim(),
      head: h,
      to,
      col: inner ? inner.indent : first.indent + 2,
    }
  })
}

// The text of a key's value: the inline part, the body of a block scalar, and
// the continuation lines of a plain scalar written over several lines.
function valueText(L: Ln[], i: number): string {
  const k = kv(L[i]!)!
  const parts = [k.value]
  for (let j = i + 1; j < L.length; j++) {
    const l = L[j]!
    if (l.block || l.indent > k.col) parts.push(l.text)
    else break
  }
  return parts.join(' ')
}

function jobIf(L: Ln[], job: Job): { line: number; text: string } | null {
  for (let i = job.head + 1; i < job.to; i++) {
    const l = L[i]!
    const k = kv(l)
    if (!l.block && l.indent === job.col && k && k.key === 'if') {
      return { line: l.n, text: valueText(L, i) }
    }
  }
  return null
}

type Step = { from: number; to: number; col: number; job: number }

function stepsOf(L: Ln[], jobs: Job[]): Step[] {
  const out: Step[] = []
  const push = (from: number, to: number) => {
    const dash = /^-\s+/.exec(L[from]!.text)?.[0].length ?? 2
    out.push({
      from,
      to,
      col: L[from]!.indent + dash,
      job: jobs.findIndex((j) => from >= j.head && from < j.to),
    })
  }
  for (let s = 0; s < L.length; s++) {
    const k = kv(L[s]!)
    if (!k || k.key !== 'steps' || k.value !== '') continue
    const firstItem = L[s + 1]
    if (!firstItem || firstItem.block || !firstItem.text.startsWith('- ')) continue
    const itemIndent = firstItem.indent
    let cur = s + 1
    let closed = false
    for (let i = s + 2; i < L.length; i++) {
      const l = L[i]!
      if (l.block) continue
      if (l.indent < itemIndent || (l.indent === itemIndent && !l.text.startsWith('- '))) {
        push(cur, i)
        closed = true
        break
      }
      if (l.indent === itemIndent) {
        push(cur, i)
        cur = i
      }
    }
    if (!closed) push(cur, L.length)
  }
  return out
}

function stepUses(L: Ln[], st: Step): { line: number; value: string } | null {
  for (let i = st.from; i < st.to; i++) {
    const k = kv(L[i]!)
    if (k && k.key === 'uses' && k.col === st.col) return { line: L[i]!.n, value: unq(k.value) }
  }
  return null
}

// The lines a shell would run: an inline `run:` value or the body of a `run: |`
// block, with continuation lines joined and shell comments cut.
function shellCommands(L: Ln[]): { n: number; text: string }[] {
  const out: { n: number; text: string }[] = []
  let acc: { n: number; text: string; last: number } | null = null
  const flush = () => {
    if (acc) out.push({ n: acc.n, text: acc.text.replace(/\s#.*$/, '') })
    acc = null
  }
  for (let i = 0; i < L.length; i++) {
    const l = L[i]!
    let text: string | null = null
    if (l.block) {
      if (l.owner === 'run' && !l.text.startsWith('#')) text = l.text
    } else {
      const k = kv(l)
      if (k && k.key === 'run' && k.value && !BLOCK_INDICATOR.test(k.value)) text = unq(k.value)
    }
    if (text === null) continue
    if (acc && acc.text.endsWith('\\') && acc.last === i - 1) {
      acc.text = `${acc.text.slice(0, -1)} ${text}`
      acc.last = i
    } else {
      flush()
      acc = { n: l.n, text, last: i }
    }
  }
  flush()
  return out
}

// Every line of a run text: the lines of the body of a `run: |` block, comment lines and the
// text after a # included, and a plain one-line `run:` value (the line reader has already
// cut its YAML comment). GitHub puts the value of an expression into the run text before
// the shell starts, so an expression is read wherever it stands in the text.
function runTexts(L: Ln[]): { n: number; text: string }[] {
  const out: { n: number; text: string }[] = []
  for (const l of L) {
    if (l.block) {
      if (l.owner === 'run') out.push({ n: l.n, text: l.text })
      continue
    }
    const k = kv(l)
    if (k && k.key === 'run' && k.value && !BLOCK_INDICATOR.test(k.value)) {
      out.push({ n: l.n, text: unq(k.value) })
    }
  }
  return out
}

// ---- boolean expressions ---------------------------------------------------

// The text of an `if` value read as one expression: a YAML block indicator, a
// pair of double quotes and the `${{ }}` wrapper are taken off.
function exprOf(text: string): string {
  let t = text
    .trim()
    .replace(/^[|>](?:[1-9][+-]?|[+-][1-9]?)?(?=\s|$)/, '')
    .trim()
  const dq = /^"([\s\S]*)"$/.exec(t)
  if (dq) t = dq[1]!.trim()
  const m = /^\$\{\{([\s\S]*)\}\}$/.exec(t)
  return (m ? m[1]! : t).trim()
}

// Calls at(i, depth) for each character of an expression that is outside a
// single-quoted string. `depth` counts the parentheses open before the character.
function walkExpr(expr: string, at: (i: number, depth: number) => void): void {
  let depth = 0
  let inString = false
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i]!
    if (c === "'") {
      inString = !inString
      continue
    }
    if (inString) continue
    at(i, depth)
    if (c === '(') depth += 1
    else if (c === ')') depth -= 1
  }
}

// The expression with each quoted string blanked (the length is kept).
function outsideStrings(expr: string): string {
  const out = Array.from({ length: expr.length }, () => ' ')
  walkExpr(expr, (i) => {
    out[i] = expr[i]!
  })
  return out.join('')
}

// True when an expression holds a [ outside a quoted string.
function indexesInto(expr: string): boolean {
  return outsideStrings(expr).includes('[')
}
const INDEX_FOUND =
  'an expression holds no [ outside a quoted string: write the name with dots (github.event.name)'

// True when an expression reads more than a dotted name outside a quoted string: a * directly
// after a dot, a . or [ directly after a ) (a part of a function's result), or the word
// github or secrets with no dot and name after it. White space changes nothing.
const CONTEXT_BREAKS = [
  /\.\s*\*/,
  /\)\s*[.[]/,
  /(?<![\w.-])(?:github|secrets)(?![\w-])(?!\s*\.\s*[A-Za-z_])/i,
]
function breaksContextName(expr: string): boolean {
  const text = outsideStrings(expr)
  return CONTEXT_BREAKS.some((re) => re.test(text))
}
const INPUT_CASE = 'an input name is written in lower case: the runner reads it without case'
const CONTEXT_FOUND =
  'an expression reads a context by a dotted name: no github.* or secrets.*, no part of a function result, no github or secrets with no name after it'

// True when an expression holds a \ outside a quoted string: the expression language has no
// such character there. A \ inside a quoted string is text.
const holdsBackslash = (expr: string): boolean => outsideStrings(expr).includes('\\')
const BACKSLASH_FOUND =
  'an expression holds no back slash outside a quoted string: the expression language has no such character there'

// What is wrong with an expression, or null: an index [, a back slash, or a context that is
// not read by its dotted name.
const expressionProblem = (expr: string): string | null =>
  indexesInto(expr)
    ? INDEX_FOUND
    : holdsBackslash(expr)
      ? BACKSLASH_FOUND
      : breaksContextName(expr)
        ? CONTEXT_FOUND
        : null

// The contexts an expression reads (without case), with or without a name after them: each
// word outside a quoted string that does not stand after a dot (white space around a dot
// changes nothing, and a back slash starts no word) and is not a function name (a ( follows it)
// or a literal (true, false, null; a number does not start with a letter).
function contextsRead(expr: string): string[] {
  const text = outsideStrings(expr).replace(/\s*\.\s*/g, '.')
  return [...text.matchAll(/(?<![\w.\\-])([A-Za-z_][\w-]*)(?!\s*\()(?![\w-])/g)]
    .map((m) => m[1]!.toLowerCase())
    .filter((name) => !['true', 'false', 'null'].includes(name))
}

// The parts of an expression either side of an operator that sits outside every
// parenthesis and every string.
function splitTop(expr: string, op: '&&' | '||'): string[] {
  const parts: string[] = []
  let from = 0
  walkExpr(expr, (i, depth) => {
    if (depth === 0 && expr.startsWith(op, i)) {
      parts.push(expr.slice(from, i).trim())
      from = i + op.length
    }
  })
  parts.push(expr.slice(from).trim())
  return parts
}

// True when the operator appears anywhere in the expression, at any depth.
function hasOperator(expr: string, op: '&&' | '||'): boolean {
  let found = false
  walkExpr(expr, (i) => {
    if (expr.startsWith(op, i)) found = true
  })
  return found
}

// Parentheses that enclose the entire expression are taken off.
function stripParens(expr: string): string {
  let t = expr.trim()
  while (t.startsWith('(')) {
    const text = t
    let closeAt = -1
    walkExpr(text, (i, depth) => {
      if (text[i] === ')' && depth === 1 && closeAt < 0) closeAt = i
    })
    if (closeAt !== text.length - 1) break
    t = text.slice(1, -1).trim()
  }
  return t
}

// The terms an expression joins by && at its top level. A parenthesised group
// that holds no || is opened; a group that holds one stays a single term.
function conjuncts(expr: string): string[] {
  const out: string[] = []
  for (const part of splitTop(stripParens(expr), '&&')) {
    const p = stripParens(part)
    if (splitTop(p, '||').length === 1 && splitTop(p, '&&').length > 1) out.push(...conjuncts(p))
    else out.push(p)
  }
  return out
}

// ---- shell words -----------------------------------------------------------

// The commands of one shell line: the line is cut at && || | and ; that sit
// outside quotes.
function splitCommands(text: string): string[] {
  const out: string[] = []
  let q: string | null = null
  let from = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (q) {
      if (c === '\\' && q === '"') i += 1
      else if (c === q) q = null
      continue
    }
    if (c === '\\') {
      i += 1
      continue
    }
    if (c === '"' || c === "'") {
      q = c
      continue
    }
    const two = text.slice(i, i + 2)
    if (two === '&&' || two === '||') {
      out.push(text.slice(from, i))
      from = i + 2
      i += 1
    } else if (c === '|' || c === ';') {
      out.push(text.slice(from, i))
      from = i + 1
    }
  }
  out.push(text.slice(from))
  return out.map((s) => s.trim()).filter(Boolean)
}

const SHELL_KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{'])
const COMMAND_PREFIXES = new Set(['sudo', 'env', 'time', 'command', 'exec', 'nohup'])

// The words of one command. The words in front of the command itself are taken
// off: shell keywords (if, then, do), sudo and its flags, and VAR=value words.
function wordsOf(segment: string): string[] {
  const words = segment.split(/\s+/).filter(Boolean)
  let i = 0
  let prefixed = false
  for (; i < words.length; i++) {
    const w = words[i]!
    if (SHELL_KEYWORDS.has(w) || /^[A-Za-z_]\w*=/.test(w)) continue
    if (COMMAND_PREFIXES.has(w)) {
      prefixed = true
      continue
    }
    if (prefixed && w.startsWith('-')) continue
    break
  }
  return words.slice(i)
}

// Quoted text is replaced by spaces, so what a quote holds is not read as YAML.
function blankQuoted(s: string): string {
  let q: string | null = null
  let out = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (q) {
      if (q === '"' && c === '\\') {
        out += '  '
        i += 1
      } else if (q === "'" && c === "'" && s[i + 1] === "'") {
        out += '  '
        i += 1
      } else if (c === q) {
        q = null
        out += c
      } else {
        out += ' '
      }
      continue
    }
    if ((c === '"' || c === "'") && (i === 0 || /[\s[{,:]/.test(s[i - 1]!))) q = c
    out += c
  }
  return out
}

// ---- the rules -------------------------------------------------------------

const PINNED = /@[0-9a-f]{40}$/
const EXACT_CLI = /^(?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/
const KNOWN_TRIGGERS = ['push', 'pull_request', 'workflow_run', 'workflow_dispatch', 'schedule']
const KNOWN_ACTIONS = ['actions/checkout', 'actions/setup-node', 'pnpm/action-setup']
const KNOWN_ACTION = new RegExp(`^(?:${KNOWN_ACTIONS.join('|')})(?:@|$)`)
const INSTALL_VERBS = new Set(['i', 'install', 'add'])
const SHELLS = String.raw`(?:sh|bash|zsh|dash|ksh)`
const PIPED_INTO_SHELL = new RegExp(
  String.raw`\b(?:curl|wget)\b[^\n]*\|\s*(?:sudo\s+(?:-\S+\s+)*)?${SHELLS}\b`
)
const SHELL_OF_DOWNLOAD = new RegExp(
  String.raw`\b${SHELLS}\s+(?:-\w+\s+)*["']?(?:<\(|\$\()\s*(?:curl|wget)\b`
)
// A dotted context name (`github.event`) as a pattern. It is read without case, and white
// space around a dot changes nothing. `whole` ends the pattern at a word boundary; a
// prefix such as `workflow_run.head_` has none.
function contextRef(name: string, whole = true): RegExp {
  const dotted = name.split('.').join(String.raw`\s*\.\s*`)
  return new RegExp(String.raw`\b${dotted}${whole ? String.raw`\b` : ''}`, 'i')
}
const RUN_CONTEXTS = ['github', 'runner', 'secrets']
const EVENT_TEXTS = [contextRef('github.event'), contextRef('github.head_ref')]
const HEAD_REF = contextRef('workflow_run.head_', false)
// The three terms of a run that this repository's own push made, and the dispatch
// term. A term counts when it is one whole && term of its branch.
const OWN_PUSH: [string, RegExp][] = [
  [
    "github.event.workflow_run.event == 'push'",
    /^github\.event\.workflow_run\.event\s*==\s*'push'$/,
  ],
  [
    'github.event.workflow_run.head_repository.full_name == github.repository',
    /^github\.event\.workflow_run\.head_repository\.full_name\s*==\s*github\.repository$/,
  ],
  [
    "github.event.workflow_run.conclusion == 'success'",
    /^github\.event\.workflow_run\.conclusion\s*==\s*'success'$/,
  ],
]
const DISPATCH_TERM = /^github\.event_name\s*==\s*'workflow_dispatch'$/
const DUMP_PATH = /\.dump(?:\.age)?$/
const RUNS_DUMP = /\bpg_dump(?:all)?\b|\buat:refresh\b|\brefresh:staging\b|\brefresh-staging\.mjs\b/
const DUMP_NAME = /\bDUMP_FILE\b|\.dump(?:\.age)?\b/
const RELEASE_UPLOAD = /\bgh\s+release\s+(?:upload|create)\b/
const RUN_DOWNLOAD = /\bgh\s+run\s+download\b/
const MASTER_TERM = /^github\.ref\s*==\s*'refs\/heads\/master'$/
const STATUS_FUNCTION = /\b(?:always|cancelled)\s*\(\s*\)/i
const URL_VARIABLE = /\$\{?[A-Z][A-Z0-9_]*_URL\b/
const PROD_SECRET = 'PROD_READONLY_DATABASE_URL'

// The ${{ }} expressions in a text, each with the index of its ${{ and the index after
// its closing }} (-1 when no }} closes it on the text, or when another ${{ opens first).
// A single-quoted string inside an expression is skipped when the }} is looked for ('' in
// a string is one quote), so a }, a { or a }} inside a string does not end the expression.
// Every place that reads past an expression calls this.
type Expr = { start: number; end: number }
function expressionsIn(text: string): Expr[] {
  const out: Expr[] = []
  let from = 0
  for (;;) {
    const start = text.indexOf('${{', from)
    if (start < 0) return out
    let end = -1
    let inString = false
    for (let j = start + 3; j < text.length; j++) {
      const c = text[j]!
      if (inString) {
        if (c !== "'") continue
        if (text[j + 1] === "'") j += 1
        else inString = false
      } else if (c === "'") {
        inString = true
      } else if (c === '}' && text[j + 1] === '}') {
        end = j + 2
        break
      } else if (c === '$' && text.startsWith('${{', j)) {
        break
      }
    }
    out.push({ start, end })
    if (end < 0) return out
    from = end
  }
}

// The text of each ${{ }} expression in a text.
const expressionBodies = (text: string): string[] =>
  expressionsIn(text).map((e) => text.slice(e.start, e.end < 0 ? text.length : e.end))

// How a text uses the secrets context. `secrets.NAME` (a letter or _ after the dot, no
// white space around it) reads the secret NAME. Every other use of the word reads every
// secret: secrets.*, secrets[, the bare word as an argument, white space around the dot.
// The rules that count a secret and the rule for the production secret both call this.
function secretUse(text: string): { names: string[]; all: boolean } {
  const names: string[] = []
  let all = false
  for (const m of text.matchAll(/(?<![\w.])secrets(?!\w)/gi)) {
    const named = /^\.([A-Za-z_][\w-]*)/.exec(text.slice(m.index + m[0].length))
    if (named) names.push(named[1]!)
    else all = true
  }
  return { names, all }
}
const usesAnySecret = (text: string): boolean => {
  const u = secretUse(text)
  return u.all || u.names.length > 0
}
const usesProdSecret = (text: string): boolean => {
  const u = secretUse(text)
  return u.all || u.names.some((n) => n.toUpperCase() === PROD_SECRET)
}

// The expressions on a line: each ${{ }} on it, and an `if` value written without the braces.
function expressionsOf(l: Ln): string[] {
  const out = expressionBodies(l.text)
  const k = kv(l)
  if (k && k.key === 'if' && !k.value.includes('${{')) out.push(k.value)
  return out
}

// A line that reads a secret: in an expression, through secrets: inherit, or through the
// railway-env action.
function readsSecret(l: Ln): boolean {
  if (expressionsOf(l).some(usesAnySecret)) return true
  const k = kv(l)
  if (!k) return false
  return (
    (k.key === 'secrets' && k.value === 'inherit') ||
    (k.key === 'uses' && /railway-env/.test(k.value))
  )
}

// A line that reads the production secret: in an expression, as every secret, or
// through secrets: inherit.
function readsProdSecret(l: Ln): boolean {
  if (expressionsOf(l).some(usesProdSecret)) return true
  const k = kv(l)
  return k !== null && k.key === 'secrets' && k.value === 'inherit'
}

// The branches of an expression that a top-level || joins. A group in parentheses
// that holds a || is opened.
function orBranches(expr: string): string[] {
  const e = stripParens(expr)
  const parts = splitTop(e, '||')
  return parts.length > 1 ? parts.flatMap(orBranches) : [e]
}

const brief = (s: string): string => (s.length > 70 ? `${s.slice(0, 67)}...` : s)

// What is wrong with the `if` of a job that must run only for this repository's own
// push, as text (empty when nothing is). The `if` is read as its top-level ||
// branches. Each branch holds the three own-push terms, or the dispatch term, and a
// term counts only as a top-level && term of its branch: not under !, !=, a function
// or a further comparison.
function ownPushProblems(cond: string | null): string[] {
  const names = OWN_PUSH.map(([n]) => n)
  if (cond === null) return [`the job has no if (missing: ${names.join(', ')})`]
  const out: string[] = []
  for (const branch of orBranches(exprOf(cond))) {
    const terms = conjuncts(branch)
    if (terms.some((t) => DISPATCH_TERM.test(t))) continue
    const missing = OWN_PUSH.filter(([, re]) => !terms.some((t) => re.test(t))).map(([n]) => n)
    if (missing.length) {
      out.push(`the branch '${brief(branch)}' is missing ${missing.join(', ')}`)
    }
  }
  return out
}

// True when the `if` joins the master term to the rest by && at its top level.
function joinsMasterTerm(cond: string): boolean {
  const e = stripParens(exprOf(cond))
  if (splitTop(e, '||').length > 1) return false
  return conjuncts(e).some((t) => MASTER_TERM.test(t))
}

const isGlobalFlag = (t: string): boolean =>
  t === '--global' || t === '--location=global' || /^-[A-Za-z]*g[A-Za-z]*$/.test(t)

// The package specs that npx, pnpm dlx and yarn dlx run: each -p/--package value, or
// the first word that is not a flag.
function runnerSpecs(args: string[]): string[] {
  const named: string[] = []
  const bare: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (a === '-p' || a === '--package') {
      if (args[i + 1]) named.push(args[++i]!)
    } else if (a.startsWith('--package=')) {
      named.push(a.slice('--package='.length))
    } else if (!a.startsWith('-')) {
      bare.push(a)
      break
    }
  }
  return named.length ? named : bare
}
const plainWords = (words: string[]): string[] => words.filter((w) => !w.startsWith('-'))

// True when a line holds a ${{ that no }} closes on the same line.
function opensExpression(text: string): boolean {
  return expressionsIn(text).some((e) => e.end < 0)
}

// True when a flow sequence or flow mapping starts in the value and is still open
// at the end of the line.
function opensFlow(value: string): boolean {
  const v = blankText(value).trim()
  if (!v.startsWith('[') && !v.startsWith('{')) return false
  let depth = 0
  for (const c of v) {
    if (c === '[' || c === '{') depth += 1
    else if (c === ']' || c === '}') depth -= 1
  }
  return depth > 0
}

// An anchor (&name), an alias (*name) or a merge key (<<:) at the start of a node.
function hasAnchorForm(l: Ln): boolean {
  if (/^(?:-\s+)*["']?<<["']?\s*:/.test(l.text)) return true
  const k = kv(l)
  // The value of a run key is shell text: only a node that starts with & or * counts.
  if (k && k.key === 'run') return /^[&*][\w-]+(?:\s|$)/.test(k.value)
  return /(?:^-\s+|:\s+|[[{,]\s*)[&*][A-Za-z0-9_-]+(?=\s|[,\]}]|$)/.test(blankText(l.text))
}

// What is wrong with the `if` at line i, or null. An `if` is a bare expression or
// exactly one ${{ }} with nothing outside it; as a block scalar it is >- or |-.
function unsoundIf(L: Ln[], i: number): string | null {
  const k = kv(L[i]!)!
  const isBlock = BLOCK_INDICATOR.test(k.value)
  if (isBlock && k.value !== '>-' && k.value !== '|-') {
    return `a block scalar if is written >- or |- (found ${k.value})`
  }
  const text = valueText(L, i)
  const body = isBlock ? text.slice(k.value.length).trim() : text.trim()
  const quoted = /^(["'])([\s\S]*)\1$/.exec(body)
  const inner = quoted ? quoted[2]! : body
  if (!inner.includes('${{')) return null
  const exprs = expressionsIn(inner)
  if (exprs.length === 1 && exprs[0]!.start === 0 && exprs[0]!.end === inner.length) return null
  return `an if is a bare expression or exactly one \${{ }} with nothing outside it (found '${brief(inner)}')`
}

// The text with each ${{ }} and each quoted string blanked, so a colon, a bracket or a !
// inside one is not read as structure. The length is kept.
function blankText(s: string): string {
  let out = s
  for (const e of expressionsIn(s)) {
    const to = e.end < 0 ? s.length : e.end
    out = out.slice(0, e.start) + '_'.repeat(to - e.start) + out.slice(to)
  }
  return blankQuoted(out)
}

// The key of a line of structure, after its list dashes: the text before the first colon
// that white space or the end of the line follows. null when the line holds no such colon.
function keyText(rest: string): string | null {
  const b = blankText(rest)
  for (let i = 0; i < b.length; i++) {
    if (b[i] === ':' && (i + 1 === b.length || /\s/.test(b[i + 1]!))) {
      return rest.slice(0, i).trim()
    }
  }
  return null
}

// The items of a one-line flow value, at every depth. `key` is the text before the colon
// of the item (null when it has none), `start` the item and `after` the text after its
// colon, both with quoted text and ${{ }} blanked.
type FlowItem = { depth: number; key: string | null; start: string; after: string }
function flowItems(value: string): FlowItem[] {
  const v = value.trim()
  const b = blankText(v)
  const items: FlowItem[] = []
  const outer: { from: number; colon: number }[] = []
  let seg = { from: 0, colon: -1 }
  const end = (to: number) => {
    const at = b.slice(seg.from, to).search(/\S/)
    if (at < 0) return
    const from = seg.from + at
    items.push({
      depth: outer.length,
      key: seg.colon >= 0 ? v.slice(from, seg.colon).trim() : null,
      start: b.slice(from, to).trim(),
      after: seg.colon >= 0 ? b.slice(seg.colon + 1, to).trim() : '',
    })
  }
  for (let i = 0; i < b.length; i++) {
    const c = b[i]!
    if (c === '{' || c === '[') {
      outer.push(seg)
      seg = { from: i + 1, colon: -1 }
    } else if (c === '}' || c === ']') {
      end(i)
      seg = outer.pop() ?? { from: i + 1, colon: -1 }
    } else if (c === ',') {
      end(i)
      seg = { from: i + 1, colon: -1 }
    } else if (
      c === ':' &&
      seg.colon < 0 &&
      (/[\s,\]}]/.test(b[i + 1] ?? ' ') || /["']/.test(b[i - 1] ?? ''))
    ) {
      seg.colon = i
    }
  }
  return items
}

// What a one-line flow value holds that the reader does not follow, or null: a tag where
// a key, a value or an item starts, and a key that is not a plain name (a ? before the
// name is one).
function flowProblem(value: string): string | null {
  for (const it of flowItems(value)) {
    if (it.start.startsWith('!') || it.after.startsWith('!')) {
      return 'a tag where a key, a value or an item starts'
    }
    if (/^\?(?:\s|$)/.test(it.start) || (it.key !== null && !PLAIN_KEY.test(it.key))) {
      return 'a key that is not a plain name'
    }
  }
  return null
}

// The keys at the top level of a one-line flow mapping (`{ a: b, "c": d }`).
const flowKeys = (value: string): string[] =>
  flowItems(value)
    .filter((it) => it.depth === 1 && it.key !== null)
    .map((it) => unq(it.key!))

// True when the line sets a `cache` input: a `cache` key, or a `with` key whose one-line
// flow mapping holds a `cache` key (`cache-dependency-path` is another key). An input name
// is compared without case. This search looks at more than the reader accepts as a key: a
// quoted key counts too, because an input that must be absent is found in every spelling.
const isCacheInput = (name: string): boolean => name.toLowerCase() === 'cache'
function setsCacheInput(l: Ln): boolean {
  if (l.block) return false
  if (/^(?:-\s+)*(["']?)cache\1\s*:/i.test(l.text)) return true
  const k = kv(l)
  return (
    k !== null &&
    k.key === 'with' &&
    k.value.startsWith('{') &&
    flowKeys(k.value).some(isCacheInput)
  )
}

// The cache inputs that known actions set in the jobs that read the production secret (a
// secret in the workflow-level env counts for every job). The rule and the check of the
// lint's own workflow files both call this.
function cacheInputs(L: Ln[]): { line: number; job: string; action: string }[] {
  const jobs = jobsOf(L)
  const inAJob = (i: number) => jobs.some((j) => i >= j.head && i < j.to)
  const workflowReads = L.some((l, i) => !inAJob(i) && readsProdSecret(l))
  const out: { line: number; job: string; action: string }[] = []
  for (const st of stepsOf(L, jobs)) {
    const job = jobs[st.job]
    if (!job) continue
    if (!workflowReads && !L.slice(job.head, job.to).some(readsProdSecret)) continue
    const u = stepUses(L, st)
    if (!u || !KNOWN_ACTION.test(u.value)) continue
    for (let i = st.from; i < st.to; i++) {
      if (setsCacheInput(L[i]!)) {
        out.push({ line: L[i]!.n, job: job.id, action: u.value.replace(/@.*/, '') })
      }
    }
  }
  return out
}

// The lines directly under the block `with` of a step: the lines at the indent of its first
// line. A one-line `with` has none.
function withInputs(L: Ln[], st: Step): number[] {
  const out: number[] = []
  for (let i = st.from; i < st.to; i++) {
    const w = kv(L[i]!)
    if (!w || w.key !== 'with' || w.col !== st.col || w.value !== '') continue
    const first = L[i + 1]
    if (!first || first.block || first.indent <= w.col) continue
    for (let j = i + 1; j < st.to && (L[j]!.block || L[j]!.indent > w.col); j++) {
      if (!L[j]!.block && L[j]!.indent === first.indent) out.push(j)
    }
  }
  return out
}

function lintSource(file: string, kind: Kind, src: string): Finding[] {
  const L = readLines(src)
  const found: Finding[] = []
  const add = (line: number, rule: Rule, what: string) => found.push({ file, line, rule, what })
  const triggers = kind === 'workflow' ? triggersOf(L) : new Map<string, number>()
  const jobs = jobsOf(L)
  const steps = stepsOf(L, jobs)
  const isCheckout = (v: string) => /^actions\/checkout(?:@|$)/.test(v)
  const isUpload = (v: string) => /^actions\/upload-artifact(?:@|$)/.test(v)
  const isDownload = (v: string) => /^actions\/download-artifact(?:@|$)/.test(v)
  const isCacheSave = (v: string) => /^actions\/cache(?:\/save)?(?:@|$)/.test(v)
  const inAJob = (i: number) => jobs.some((j) => i >= j.head && i < j.to)
  const stepLines = (st: Step) => L.slice(st.from, st.to)
  const commands = shellCommands(L)

  // The lines of the `if` of a job and of the `if` of a step. A key named `if` in any
  // other place is an ordinary key.
  const ifLines = new Set<number>()
  for (const job of jobs) {
    for (let i = job.head + 1; i < job.to; i++) {
      const l = L[i]!
      if (!l.block && l.indent === job.col && !l.text.startsWith('- ') && kv(l)?.key === 'if') {
        ifLines.add(i)
      }
    }
  }
  for (const st of steps) {
    for (let i = st.from; i < st.to; i++) {
      const k = kv(L[i]!)
      if (k && k.key === 'if' && k.col === st.col) ifLines.add(i)
    }
  }

  // plain-yaml
  for (const n of oddCharacterLines(src)) {
    add(
      n,
      'plain-yaml',
      'a file holds only the characters U+0020 to U+007E, a line feed, a carriage return before a line feed and a tab'
    )
  }
  // The lines of `jobs` and of each job id: the value of each is a block.
  const blockValued = new Set<number>()
  const jobsAt = L.findIndex((l) => !l.block && l.indent === 0 && kv(l)?.key === 'jobs')
  if (jobsAt >= 0) {
    blockValued.add(jobsAt)
    let idIndent = -1
    for (let i = jobsAt + 1; i < L.length; i++) {
      const l = L[i]!
      if (l.block) continue
      if (l.indent === 0 && !l.text.startsWith('- ')) break
      if (idIndent < 0) idIndent = l.indent
      if (l.indent === idIndent) blockValued.add(i)
    }
  }
  for (const [i, l] of L.entries()) {
    if (!l.block) {
      const k = kv(l)
      if (hasAnchorForm(l)) {
        add(l.n, 'plain-yaml', 'the reader follows no anchor, alias or merge key')
      }
      if (l.tabbed) {
        add(
          l.n,
          'plain-yaml',
          'indentation is spaces: a tab in the leading white space is not read'
        )
      }
      const rest = l.text.replace(/^(?:-\s+)+/, '')
      const v = k ? k.value : rest
      if (v.startsWith('!')) {
        add(l.n, 'plain-yaml', 'the reader follows no tag (a value that starts with !)')
      }
      if (l.quoteEscape) {
        add(
          l.n,
          'plain-yaml',
          'a line holds no back slash beside a double quote: a YAML reader decodes an escape and this reader does not'
        )
      }
      const closed = v.startsWith('"') ? /^"[^"]*"$/ : /^'(?:[^']|'')*'$/
      if (/^["']/.test(v) && !closed.test(v)) {
        add(l.n, 'plain-yaml', 'a quoted value closes with its own quote on its line')
      }
      if (
        /^[[{]/.test(v) &&
        ((v.match(/"/g)?.length ?? 0) % 2 || (v.match(/'/g)?.length ?? 0) % 2)
      ) {
        add(l.n, 'plain-yaml', 'a one-line flow value holds an even count of " and of \'')
      }
      const next = L[i + 1]
      if (next && !next.block && !opensFlow(v) && !BLOCK_INDICATOR.test(v)) {
        // A value starts on the line of its key (or of its dash) and ends there.
        const from = k ? k.col : l.indent
        const deeper = next.indent > from
        const nextRest = next.text.replace(/^(?:-\s+)+/, '')
        const nextIsKeyOrItem =
          kv(next) !== null || /^-(?:\s|$)/.test(next.text) || keyText(nextRest) !== null
        if (deeper && v === '' && !nextIsKeyOrItem && k) {
          add(l.n, 'plain-yaml', 'a value starts on the line of its key, not on a line below it')
        } else if (deeper && v !== '') {
          add(l.n, 'plain-yaml', 'a value ends on the line of its key: no continuation line')
        }
      }
      if (/^(?:---|\.\.\.)(?:\s|$)/.test(l.text)) {
        add(
          l.n,
          'plain-yaml',
          'a --- is allowed only as the first line of structure, alone on its line; a ... line is a second document'
        )
      }
      if (/^(?:-\s+)*[?:](?:\s|$)/.test(l.text)) {
        add(l.n, 'plain-yaml', 'the reader follows no explicit key or value (a line of ? or :)')
      }
      if (!k && !/^[[{]/.test(rest)) {
        const key = keyText(rest)
        if (key !== null && !PLAIN_KEY.test(key)) {
          add(
            l.n,
            'plain-yaml',
            'a key is a plain name: a letter or _, then letters, digits, _ and -, written plain'
          )
        }
      }
      if (/^[[{]/.test(v)) {
        const problem = flowProblem(v)
        if (problem) add(l.n, 'plain-yaml', `a one-line flow value holds ${problem}`)
      }
      if (opensFlow(v)) {
        add(l.n, 'plain-yaml', 'a flow sequence or flow mapping closes on the line it opens on')
      } else if (l.text === '-' || /^[[{]/.test(l.text)) {
        add(
          l.n,
          'plain-yaml',
          'a flow value stands on the line of its key or its dash, not on a line of its own'
        )
      } else if (/^(?:-\s+)+\{/.test(l.text)) {
        add(l.n, 'plain-yaml', 'a list item is a block mapping, not a flow mapping')
      } else if (k && /^[[{]/.test(k.value) && (k.key === 'steps' || blockValued.has(i))) {
        add(
          l.n,
          'plain-yaml',
          'the value of jobs, of a job id and of steps is a block, not a flow mapping or flow sequence'
        )
      }
    }
    const foldedIf = l.block && l.owner === 'if' && ifLines.has(l.head)
    if (!foldedIf && opensExpression(l.text)) {
      add(
        l.n,
        'plain-yaml',
        'a ${{ closes on the line it opens on (the if of a job or of a step may span lines as a block scalar)'
      )
    }
  }
  // An expression holds no index [ outside a quoted string, and reads a context by its
  // dotted name. The if of a job and of a step is read as a whole (it may span lines, and
  // may be written without the braces).
  for (const [i, l] of L.entries()) {
    if (ifLines.has(i) || (l.block && ifLines.has(l.head))) continue
    const problem = expressionBodies(l.text).map(expressionProblem).find(Boolean)
    if (problem) add(l.n, 'plain-yaml', problem)
  }
  for (const i of ifLines) {
    const text = valueText(L, i)
    const problem = (text.includes('${{') ? expressionBodies(text) : [text])
      .map(expressionProblem)
      .find(Boolean)
    if (problem) add(L[i]!.n, 'plain-yaml', problem)
  }

  // known-triggers
  for (const [name, line] of triggers) {
    if (/[A-Z]/.test(name)) {
      add(line, 'plain-yaml', 'an event name is written in lower case')
      continue
    }
    if (name === 'pull_request_target' || KNOWN_TRIGGERS.includes(name)) continue
    add(line, 'known-triggers', `on holds only ${KNOWN_TRIGGERS.join(', ')} (found '${name}')`)
  }

  // pinned-uses, known-actions
  L.forEach((l, i) => {
    const k = kv(l)
    if (!k || k.key !== 'uses') return
    const v = unq(k.value)
    if (!(v.startsWith('./') || PINNED.test(v))) {
      add(
        l.n,
        'pinned-uses',
        `a non-local uses ends in @<40-hex commit id>, with the tag as a trailing comment (found '${v}')`
      )
    }
    const atJobLevel = jobs.some((j) => i > j.head && i < j.to && k.col === j.col)
    const local = !v.includes('..')
    const known =
      KNOWN_ACTION.test(v) ||
      (local && v.startsWith('./.github/actions/')) ||
      (local && atJobLevel && v.startsWith('./.github/workflows/'))
    if (!known) {
      add(
        l.n,
        'known-actions',
        `uses names ${KNOWN_ACTIONS.join(', ')} or a local ./.github/actions/ path; add a new action ` +
          `to the list in the same change that first uses it (found '${v}')`
      )
    }
  })

  // pinned-cli, pinned-tools
  const exact = (n: number, rule: Rule, who: string, specs: string[]) => {
    for (const t of specs) {
      const spec = unq(t)
      if (!EXACT_CLI.test(spec))
        add(n, rule, `${who} names an exact @x.y.z version (found '${spec}')`)
    }
  }
  for (const cmd of commands) {
    for (const part of splitCommands(cmd.text)) {
      const words = wordsOf(part)
      const name = (words[0] ?? '').replace(/^.*\//, '')
      const args = words.slice(1)
      if (name === 'npm') {
        const at = args.findIndex((a) => !a.startsWith('-'))
        if (at >= 0 && INSTALL_VERBS.has(args[at]!) && args.some(isGlobalFlag)) {
          exact(cmd.n, 'pinned-cli', 'a global npm install', plainWords(args.slice(at + 1)))
        }
      } else if (name === 'npx' || name === 'pnpx') {
        exact(cmd.n, 'pinned-tools', name, runnerSpecs(args))
      } else if (name === 'pnpm') {
        const dlx = args.indexOf('dlx')
        if (dlx >= 0) exact(cmd.n, 'pinned-tools', 'pnpm dlx', runnerSpecs(args.slice(dlx + 1)))
        const verb = args.findIndex((a) => INSTALL_VERBS.has(a))
        if (verb >= 0 && args.some(isGlobalFlag)) {
          exact(cmd.n, 'pinned-tools', 'a global pnpm install', plainWords(args.slice(verb + 1)))
        }
      } else if (name === 'yarn') {
        if (args[0] === 'global' && args[1] === 'add') {
          exact(cmd.n, 'pinned-tools', 'yarn global add', plainWords(args.slice(2)))
        } else if (args[0] === 'dlx') {
          exact(cmd.n, 'pinned-tools', 'yarn dlx', runnerSpecs(args.slice(1)))
        }
      }
    }
    if (PIPED_INTO_SHELL.test(cmd.text) || SHELL_OF_DOWNLOAD.test(cmd.text)) {
      add(cmd.n, 'pinned-tools', 'a download is saved and checked, never piped into a shell')
    }
  }

  // no-event-in-run
  // A run text reads the contexts github, runner and secrets only: the value of any other
  // context can hold event text, and the lint does not follow a value through another place.
  // The step gives the value to the shell in an env name, and the run text reads "$NAME".
  for (const line of runTexts(L)) {
    for (const body of expressionBodies(line.text)) {
      if (
        EVENT_TEXTS.some((re) => re.test(body)) ||
        contextsRead(body).some((c) => !RUN_CONTEXTS.includes(c))
      ) {
        add(
          line.n,
          'no-event-in-run',
          'a run text holds no ${{ github.event... }}, no ${{ github.head_ref }} and no expression that reads a context other than github, runner and secrets; the value goes through env and the text reads "$NAME"'
        )
        break
      }
    }
  }

  // no-secret-argument
  for (const cmd of commands) {
    for (const part of splitCommands(cmd.text)) {
      const words = wordsOf(part)
      if (words.length === 0 || ['[', '[[', 'test', 'echo', 'printf'].includes(words[0]!)) continue
      const text = words.join(' ')
      if (URL_VARIABLE.test(text) || expressionBodies(text).some(usesAnySecret)) {
        add(
          cmd.n,
          'no-secret-argument',
          'a command line holds no connection string and no secret; the value stays in env and ' +
            'the tool reads it by name (--from-env NAME)'
        )
        break
      }
    }
  }

  // unsound-if
  for (const i of [...ifLines].sort((a, b) => a - b)) {
    const problem = unsoundIf(L, i)
    if (problem) add(L[i]!.n, 'unsound-if', problem)
  }

  // permissions
  if (kind === 'workflow') {
    const top = L.some((l) => l.indent === 0 && kv(l)?.key === 'permissions')
    if (!top) {
      const jobsLine = L.find((l) => l.indent === 0 && kv(l)?.key === 'jobs')
      add(jobsLine ? jobsLine.n : 1, 'permissions', 'a workflow has a top-level permissions: block')
    }
  }

  // no-persisted-token
  for (const st of steps) {
    const u = stepUses(L, st)
    if (!u || !isCheckout(u.value)) continue
    // The line counts only as a key of the `with` mapping of the step itself, written plain,
    // with the value false in lower case and no quotes.
    const ok = withInputs(L, st).some((j) => {
      const k = kv(L[j]!)
      return k !== null && k.key === 'persist-credentials' && k.value === 'false'
    })
    if (!ok) add(u.line, 'no-persisted-token', 'actions/checkout sets persist-credentials: false')
  }

  // The inputs of a step: a name holds no upper-case letter (the runner reads the names of
  // inputs without case and the rules read them in lower case), and an input of a checkout
  // is not a block scalar.
  for (const st of steps) {
    const u = stepUses(L, st)
    for (const j of withInputs(L, st)) {
      const k = kv(L[j]!)
      if (k && /[A-Z]/.test(k.key)) add(L[j]!.n, 'plain-yaml', INPUT_CASE)
      if (k && u && isCheckout(u.value) && BLOCK_INDICATOR.test(k.value)) {
        add(
          L[j]!.n,
          'plain-yaml',
          'an input of a checkout stands on the line of its key, not in a block scalar'
        )
      }
    }
    for (let i = st.from; i < st.to; i++) {
      const w = kv(L[i]!)
      if (w && w.key === 'with' && w.col === st.col && w.value.startsWith('{')) {
        if (flowKeys(w.value).some((name) => /[A-Z]/.test(name))) {
          add(L[i]!.n, 'plain-yaml', INPUT_CASE)
        }
      }
    }
  }

  // no-pr-target
  if (triggers.has('pull_request_target')) {
    const at = L.find((l) => !l.block && /\bpull_request_target\b/.test(l.text))
    add(at ? at.n : 1, 'no-pr-target', 'a workflow has no pull_request_target trigger')
  }

  // pr-no-secrets
  if (triggers.has('pull_request') || triggers.has('pull_request_target')) {
    for (const l of L) {
      if (readsSecret(l)) {
        add(
          l.n,
          'pr-no-secrets',
          'a workflow with a pull_request trigger reads no secret (secrets.NAME, secrets[...], ' +
            'toJSON(secrets)) and calls no railway-env action'
        )
      }
    }
  }

  // pr-read-only
  if (triggers.has('pull_request') || triggers.has('pull_request_target')) {
    const WRITE_SCOPE = 'a workflow that a pull_request starts holds read scopes only (found write)'
    for (let i = 0; i < L.length; i++) {
      const l = L[i]!
      const k = kv(l)
      if (!k || k.key !== 'permissions') continue
      const atJobLevel = jobs.some((j) => i > j.head && i < j.to && l.indent === j.col)
      if (l.indent !== 0 && !atJobLevel) continue
      const v = unq(k.value)
      if (v === 'write-all') {
        add(l.n, 'pr-read-only', WRITE_SCOPE)
      } else if (v.startsWith('{')) {
        if (/[\w-]+["']?\s*:\s*["']?write\b/.test(v)) add(l.n, 'pr-read-only', WRITE_SCOPE)
      } else if (v === '') {
        for (let j = i + 1; j < L.length; j++) {
          const c = L[j]!
          if (!c.block && c.indent <= l.indent) break
          const ck = kv(c)
          if (ck && unq(ck.value) === 'write') add(c.n, 'pr-read-only', WRITE_SCOPE)
        }
      }
    }
  }

  // job-timeout
  if (kind === 'workflow') {
    for (const job of jobs) {
      let hasTimeout = false
      let callsWorkflow = false
      for (let i = job.head + 1; i < job.to; i++) {
        const l = L[i]!
        const k = kv(l)
        if (l.block || !k || l.indent !== job.col || l.text.startsWith('- ')) continue
        if (k.key === 'timeout-minutes' && k.value !== '') hasTimeout = true
        if (k.key === 'uses') callsWorkflow = true
      }
      if (!hasTimeout && !callsWorkflow) {
        add(L[job.head]!.n, 'job-timeout', `the job ${job.id} has timeout-minutes`)
      }
    }
  }

  // workflow-run-own-push: a job that reads a secret, that checks out a ref of the
  // triggering run or that downloads its artifacts runs only for this repository's
  // own push.
  if (triggers.has('workflow_run')) {
    const workflowSecret = L.some((l, i) => !inAJob(i) && readsSecret(l))
    const judged = new Set<number>()
    jobs.forEach((job, n) => {
      if (workflowSecret || L.slice(job.head, job.to).some(readsSecret)) judged.add(n)
    })
    for (const st of steps) {
      if (st.job < 0) continue
      const u = stepUses(L, st)
      const lines = stepLines(st)
      const takesHeadRef = lines.some((l) => !l.block && HEAD_REF.test(l.text))
      // A ref that reads a context other than github is judged as a ref of the triggering
      // run: the lint does not follow a value through another place.
      // A repository that holds any expression is judged the same way.
      const readsOtherContext = lines.some((l) => {
        const k = kv(l)
        if (k === null) return false
        if (k.key === 'repository') return expressionBodies(k.value).length > 0
        return (
          k.key === 'ref' &&
          expressionBodies(k.value).some((body) => contextsRead(body).some((c) => c !== 'github'))
        )
      })
      if (u && isCheckout(u.value) && (takesHeadRef || readsOtherContext)) judged.add(st.job)
      if (u && isDownload(u.value)) judged.add(st.job)
      if (shellCommands(lines).some((c) => RUN_DOWNLOAD.test(c.text))) judged.add(st.job)
    }
    for (const n of [...judged].sort((a, b) => a - b)) {
      const job = jobs[n]!
      const cond = jobIf(L, job)
      const problems = ownPushProblems(cond ? cond.text : null)
      if (problems.length) {
        add(
          cond ? cond.line : L[job.head]!.n,
          'workflow-run-own-push',
          'a job that reads a secret, checks out a ref of the triggering run or downloads its ' +
            'artifacts has an if whose || branches each hold the three own-push terms joined by && ' +
            `(${OWN_PUSH.map(([name]) => name).join('; ')}) or github.event_name == 'workflow_dispatch' ` +
            `(${problems.join('; ')})`
        )
      }
    }
  }

  // no-dump-artifact
  const runsDump = commands.some((c) => RUNS_DUMP.test(c.text))
  if (runsDump) {
    for (const c of commands) {
      if (RELEASE_UPLOAD.test(c.text)) {
        add(
          c.n,
          'no-dump-artifact',
          'a workflow that makes a dump uploads no artifact, saves no cache and uploads no release asset'
        )
      }
    }
  }
  for (const st of steps) {
    const u = stepUses(L, st)
    if (!u || !(isUpload(u.value) || isCacheSave(u.value))) continue
    if (runsDump) {
      add(
        u.line,
        'no-dump-artifact',
        'a workflow that makes a dump uploads no artifact, saves no cache and uploads no release asset'
      )
    }
    for (let i = st.from; i < st.to; i++) {
      const k = kv(L[i]!)
      if (!k || k.key !== 'path') continue
      const entries: { n: number; v: string }[] = []
      if (k.value === '' || BLOCK_INDICATOR.test(k.value)) {
        for (let j = i + 1; j < st.to && L[j]!.block; j++) {
          entries.push({ n: L[j]!.n, v: L[j]!.text })
        }
      } else {
        entries.push({ n: L[i]!.n, v: unq(k.value) })
      }
      for (const e of entries) {
        if (DUMP_PATH.test(e.v)) {
          add(
            e.n,
            'no-dump-artifact',
            `an artifact or cache path does not end in .dump (found '${e.v}')`
          )
        }
      }
    }
  }
  // Where a dump is made, two steps name it: the step that makes it, and the
  // if: always() step that removes it with rm.
  if (runsDump) {
    for (const st of steps) {
      const lines = stepLines(st)
      const named = lines.find(
        (l) => !(l.block && l.text.startsWith('#')) && DUMP_NAME.test(l.text)
      )
      if (!named) continue
      const stepCommands = shellCommands(lines)
      if (stepCommands.some((c) => RUNS_DUMP.test(c.text))) continue
      const always = lines.some((l) => {
        const k = kv(l)
        return k !== null && k.key === 'if' && k.col === st.col && exprOf(k.value) === 'always()'
      })
      const onlyRemoves = stepCommands.every((c) =>
        splitCommands(c.text).every(
          (part) =>
            !DUMP_NAME.test(part) || ['rm', '[', '[[', 'test'].includes(wordsOf(part)[0] ?? '')
        )
      )
      if (always && onlyRemoves) continue
      add(
        named.n,
        'no-dump-artifact',
        'where a dump is made, only the step that makes it and the if: always() step that removes ' +
          'it with rm name DUMP_FILE or a .dump path'
      )
    }
  }

  // no-dump-artifact: the job that reads the production secret saves no cache
  const workflowReadsProd = L.some((l, i) => !inAJob(i) && readsProdSecret(l))
  for (const c of cacheInputs(L)) {
    add(
      c.line,
      'no-dump-artifact',
      `a job that reads secrets.${PROD_SECRET} (${c.job}) sets no cache input on a known action`
    )
  }

  // default-branch-secrets
  if (triggers.has('workflow_dispatch')) {
    for (const job of jobs) {
      if (!workflowReadsProd && !L.slice(job.head, job.to).some(readsProdSecret)) continue
      const cond = jobIf(L, job)
      const at = cond ? cond.line : L[job.head]!.n
      if (!cond || !joinsMasterTerm(cond.text)) {
        add(
          at,
          'default-branch-secrets',
          `a job that reads secrets.${PROD_SECRET} (${job.id}) has a job-level ` +
            "if that joins github.ref == 'refs/heads/master' to its other terms by &&"
        )
      } else if (STATUS_FUNCTION.test(exprOf(cond.text))) {
        add(
          at,
          'default-branch-secrets',
          `the if of the job ${job.id} holds no always() and no cancelled(), which run the job ` +
            'when an earlier job did not succeed'
        )
      }
    }
  }

  return found.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule))
}

// ---- the self-test ---------------------------------------------------------

if (process.argv.includes('--self-test')) {
  const SHA = '0123456789abcdef0123456789abcdef01234567'
  const CHECKOUT =
    `      - uses: actions/checkout@${SHA} # v4.2.2\n` +
    '        with:\n          persist-credentials: false\n'
  const TAIL = '      - run: echo ok\n'
  const wf = (
    o: {
      on?: string
      permissions?: string
      top?: string
      job?: string
      steps?: string
      timeout?: null
    } = {}
  ): string =>
    'name: fixture\n' +
    `on:\n${o.on ?? '  push:\n    branches: [dev]\n'}` +
    (o.permissions ?? 'permissions:\n  contents: read\n') +
    (o.top ?? '') +
    `jobs:\n  build:\n${o.job ?? ''}    runs-on: ubuntu-latest\n` +
    (o.timeout === null ? '' : '    timeout-minutes: 10\n') +
    '    steps:\n' +
    (o.steps ?? CHECKOUT + TAIL)
  const PR = '  pull_request:\n'
  const DISPATCH = '  workflow_dispatch:\n'
  const RUN_ON = '  workflow_run:\n    workflows: [check]\n    types: [completed]\n'
  const SECRET_ENV = '      - run: echo ok\n        env:\n          T: ${{ secrets.SOME_TOKEN }}\n'
  const PROD_ENV =
    '      - run: echo ok\n        env:\n' +
    '          PROD_READONLY_DATABASE_URL: ${{ secrets.PROD_READONLY_DATABASE_URL }}\n'
  const HEAD_CHECKOUT =
    `      - uses: actions/checkout@${SHA} # v4.2.2\n` +
    '        with:\n' +
    '          ref: ${{ github.event.workflow_run.head_sha || github.sha }}\n' +
    '          persist-credentials: false\n'
  const OWN_IF =
    "github.event.workflow_run.event == 'push' && " +
    'github.event.workflow_run.head_repository.full_name == github.repository && ' +
    "github.event.workflow_run.conclusion == 'success'"
  const UPLOAD = (p: string) =>
    `      - uses: actions/upload-artifact@${SHA} # v4.6.2\n        with:\n          path: ${p}\n`
  const ACTION = (cmd: string) =>
    'name: fixture\ndescription: fixture\nruns:\n  using: composite\n  steps:\n' +
    `    - name: install\n      shell: bash\n      run: ${cmd}\n`

  // The job `if` of deploy-staging.yml: a dispatch on dev, or a workflow_run
  // case whose terms join by && (four joins: the event name, then the terms).
  const RUN_TERMS = [
    "github.event.workflow_run.event == 'push'",
    "github.event.workflow_run.head_branch == 'dev'",
    'github.event.workflow_run.head_repository.full_name == github.repository',
    "github.event.workflow_run.conclusion == 'success'",
  ]
  const deployIf = (joins: string[] = ['&&', '&&', '&&', '&&']): string =>
    "    if: >-\n      ${{\n        (github.event_name == 'workflow_dispatch' &&\n" +
    "          github.ref == 'refs/heads/dev') ||\n        (github.event_name == 'workflow_run' " +
    `${joins[0]}\n` +
    RUN_TERMS.map(
      (t, i) => `          ${t}${i < RUN_TERMS.length - 1 ? ` ${joins[i + 1]}` : ')'}\n`
    ).join('') +
    '      }}\n'
  const RUN_AND_DISPATCH = RUN_ON + DISPATCH
  const SECRET_INDEX =
    "      - run: echo ok\n        env:\n          T: ${{ secrets['RAILWAY_STAGING_TOKEN'] }}\n"
  const SECRET_ALL = '      - run: echo ok\n        env:\n          ALL: ${{ toJSON(secrets) }}\n'
  const SECRET_ACTION =
    '      - uses: ./.github/actions/railway-env\n        with:\n          railway-token: x\n'
  const CACHE = (action: string, p: string) =>
    `      - uses: ${action}@${SHA} # v4.2.0\n        with:\n          path: ${p}\n` +
    '          key: k-${{ github.run_id }}\n'
  const DUMP_STEP = '      - run: pg_dump "$URL" -Fc -f "$RUNNER_TEMP/x.bin"\n'
  const SECOND_JOB = (head: string, steps: string) =>
    `  second:\n${head}    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    steps:\n${steps}`

  type Case = { name: string; kind?: Kind; src: string; rule: Rule | null; also?: Rule[] }
  const cases: Case[] = [
    // pinned-uses
    {
      name: 'pinned-uses: a tag instead of a commit id is reported',
      rule: 'pinned-uses',
      src: wf({
        steps:
          CHECKOUT +
          '      - uses: actions/setup-node@v4\n        with:\n          node-version: 24\n',
      }),
    },
    {
      name: 'pinned-uses: a 39-hex id is reported',
      rule: 'pinned-uses',
      src: wf({ steps: CHECKOUT + `      - uses: actions/setup-node@${SHA.slice(1)}\n` }),
    },
    {
      name: 'pinned-uses: commit ids and a local action pass',
      rule: null,
      src: wf({
        steps:
          CHECKOUT +
          `      - uses: actions/setup-node@${SHA} # v4.4.0\n        with:\n          node-version: 24\n` +
          '      - uses: ./.github/actions/local\n' +
          '      - run: |\n          echo "uses: actions/foo@v1"\n',
      }),
    },
    // pinned-cli
    {
      name: 'pinned-cli: npm i -g with no version is reported',
      rule: 'pinned-cli',
      src: wf({ steps: CHECKOUT + '      - run: npm i -g @railway/cli\n' }),
    },
    {
      name: 'pinned-cli: a range inside a run block is reported',
      rule: 'pinned-cli',
      src: wf({
        steps:
          CHECKOUT +
          '      - run: |\n          set -e\n          npm install --global typescript@latest\n',
      }),
    },
    {
      name: 'pinned-cli: an exact version, and non-global installs, pass',
      rule: null,
      src: wf({
        steps:
          CHECKOUT +
          '      - run: npm install -g @railway/cli@4.10.0 --no-fund --no-audit\n' +
          '      - run: npm ci\n      - run: npm i left-pad\n',
      }),
    },
    {
      name: 'pinned-cli: a composite action file is read too',
      kind: 'action',
      rule: 'pinned-cli',
      src: ACTION('npm i -g @railway/cli --no-fund'),
    },
    {
      name: 'pinned-cli: a composite action with an exact version passes (no permissions needed)',
      kind: 'action',
      rule: null,
      src: ACTION('npm i -g @railway/cli@4.10.0 --no-fund'),
    },
    // permissions
    {
      name: 'permissions: no top-level block is reported, a job-level one does not count',
      rule: 'permissions',
      src: wf({ permissions: '', job: '    permissions:\n      contents: read\n' }),
    },
    {
      name: 'permissions: an empty top-level block passes',
      rule: null,
      src: wf({ permissions: 'permissions: {}\n' }),
    },
    // no-persisted-token
    {
      name: 'no-persisted-token: a checkout with no with: block is reported',
      rule: 'no-persisted-token',
      src: wf({ steps: `      - uses: actions/checkout@${SHA} # v4.2.2\n` + TAIL }),
    },
    {
      name: 'no-persisted-token: persist-credentials: true is reported',
      rule: 'no-persisted-token',
      src: wf({
        steps:
          `      - uses: actions/checkout@${SHA} # v4.2.2\n        with:\n` +
          '          persist-credentials: true\n',
      }),
    },
    {
      name: 'no-persisted-token: persist-credentials: false among other inputs passes',
      rule: null,
      src: wf({
        steps:
          `      - name: get the code\n        uses: actions/checkout@${SHA} # v4.2.2\n        with:\n` +
          '          fetch-depth: 0\n          persist-credentials: false\n',
      }),
    },
    // pr-no-secrets
    {
      name: 'pr-no-secrets: a secrets value in a pull_request workflow is reported',
      rule: 'pr-no-secrets',
      src: wf({ on: PR, steps: CHECKOUT + SECRET_ENV }),
    },
    {
      name: 'pr-no-secrets: the railway-env action in a pull_request workflow is reported',
      rule: 'pr-no-secrets',
      src: wf({
        on: PR,
        steps:
          CHECKOUT +
          '      - uses: ./.github/actions/railway-env\n        with:\n          railway-token: x\n',
      }),
    },
    {
      name: 'pr-no-secrets: a pull_request workflow with no secret passes; a push workflow may use one',
      rule: null,
      src: wf({ on: PR + '  push:\n    branches: [dev]\n' }),
    },
    {
      name: 'pr-no-secrets: a push-only workflow that uses a secret passes',
      rule: null,
      src: wf({ steps: CHECKOUT + SECRET_ENV }),
    },
    // workflow-run-own-push
    {
      name: 'workflow-run-own-push: a job if naming only the conclusion is reported',
      rule: 'workflow-run-own-push',
      src: wf({
        on: RUN_ON,
        job: "    if: ${{ github.event.workflow_run.conclusion == 'success' }}\n",
        steps: HEAD_CHECKOUT + TAIL,
      }),
    },
    {
      name: 'workflow-run-own-push: no job if at all is reported',
      rule: 'workflow-run-own-push',
      src: wf({ on: RUN_ON, steps: HEAD_CHECKOUT + TAIL }),
    },
    {
      name: 'workflow-run-own-push: all three named on one line passes',
      rule: null,
      src: wf({ on: RUN_ON, job: `    if: \${{ ${OWN_IF} }}\n`, steps: HEAD_CHECKOUT + TAIL }),
    },
    {
      name: 'workflow-run-own-push: all three named in a folded block passes',
      rule: null,
      src: wf({
        on: RUN_ON,
        job:
          "    if: >-\n      ${{ github.event.workflow_run.event == 'push' &&\n" +
          '      github.event.workflow_run.head_repository.full_name == github.repository &&\n' +
          "      github.event.workflow_run.conclusion == 'success' }}\n",
        steps: HEAD_CHECKOUT + TAIL,
      }),
    },
    {
      name: 'workflow-run-own-push: a workflow_run workflow that does not check out head_sha passes',
      rule: null,
      src: wf({ on: RUN_ON }),
    },
    // no-dump-artifact
    {
      name: 'no-dump-artifact: an upload in a workflow that runs pg_dump is reported',
      rule: 'no-dump-artifact',
      src: wf({
        steps: CHECKOUT + '      - run: pg_dump "$URL" -Fc -f "$RUNNER_TEMP/x"\n' + UPLOAD('out/'),
      }),
    },
    {
      name: 'no-dump-artifact: an upload in a workflow that runs uat:refresh is reported',
      rule: 'no-dump-artifact',
      src: wf({ steps: CHECKOUT + '      - run: pnpm uat:refresh --commit\n' + UPLOAD('out/') }),
    },
    {
      name: 'no-dump-artifact: an artifact path ending in .dump is reported',
      rule: 'no-dump-artifact',
      src: wf({ steps: CHECKOUT + UPLOAD('backups/prod.dump') }),
    },
    {
      name: 'no-dump-artifact: pg_dump into the runner temp directory, with no upload, passes',
      rule: null,
      src: wf({
        steps:
          CHECKOUT +
          '      - run: pg_dump "$URL" -Fc -f "$RUNNER_TEMP/x.bin"\n' +
          '      - if: always()\n        run: rm -f "$RUNNER_TEMP/x.bin"\n',
      }),
    },
    {
      name: 'no-dump-artifact: an upload of coverage output, with no dump command (a comment about pg_dump does not count), passes',
      rule: null,
      src: wf({ steps: CHECKOUT + '      # pg_dump is not run here\n' + UPLOAD('coverage/') }),
    },
    // default-branch-secrets
    {
      name: 'default-branch-secrets: a dispatch workflow reading the production secret with no job if is reported',
      rule: 'default-branch-secrets',
      src: wf({ on: DISPATCH, steps: CHECKOUT + PROD_ENV }),
    },
    {
      name: 'default-branch-secrets: a guard on the second job only is reported',
      rule: 'default-branch-secrets',
      src:
        wf({ on: DISPATCH, steps: CHECKOUT + PROD_ENV }) +
        "  second:\n    if: github.ref == 'refs/heads/master'\n    runs-on: ubuntu-latest\n" +
        '    timeout-minutes: 10\n    steps:\n' +
        PROD_ENV,
    },
    {
      name: "default-branch-secrets: a job if on github.ref == 'refs/heads/master' passes",
      rule: null,
      src: wf({
        on: DISPATCH,
        job: "    if: github.ref == 'refs/heads/master'\n",
        steps: CHECKOUT + PROD_ENV,
      }),
    },
    {
      name: 'default-branch-secrets: a dispatch workflow that never reads the secret passes',
      rule: null,
      src: wf({ on: DISPATCH }),
    },

    // The rule names these fixtures fix (docs/waves/ci-hardening.md): no-pr-target (the
    // pull_request_target trigger), pr-read-only (a write scope in a workflow a
    // pull_request starts), job-timeout (a job with no timeout-minutes). A cache or a
    // release upload where a dump is made is reported as no-dump-artifact,
    // toJSON(secrets) as pr-no-secrets, and a job that reads a secret in a
    // workflow_run workflow as workflow-run-own-push.
    // ---- how the terms join ----
    ...[
      'the event name',
      "the event == 'push' term",
      'the head_branch term',
      'the head_repository term',
    ].map((what, at): Case => ({
      name: `workflow-run-own-push: the && after ${what} changed to || inside the workflow_run case is reported`,
      rule: 'workflow-run-own-push',
      src: wf({
        on: RUN_AND_DISPATCH,
        job: deployIf(['&&', '&&', '&&', '&&'].map((j, i) => (i === at ? '||' : j))),
        steps: HEAD_CHECKOUT + TAIL,
      }),
    })),
    {
      name: 'workflow-run-own-push: one && changed to || in the flat form is reported',
      rule: 'workflow-run-own-push',
      src: wf({
        on: RUN_ON,
        job: `    if: \${{ ${OWN_IF.replace(' && github.event.workflow_run.head_repository', ' || github.event.workflow_run.head_repository')} }}\n`,
        steps: HEAD_CHECKOUT + TAIL,
      }),
    },
    {
      name: 'workflow-run-own-push: the if of deploy-staging, every term joined by &&, passes',
      rule: null,
      src: wf({ on: RUN_AND_DISPATCH, job: deployIf(), steps: HEAD_CHECKOUT + TAIL }),
    },
    // ---- a job that reads a secret carries the terms ----
    {
      name: 'workflow-run-own-push: a job that reads a secret by name, with no checkout and a term missing, is reported',
      rule: 'workflow-run-own-push',
      src: wf({
        on: RUN_ON,
        job: "    if: ${{ github.event.workflow_run.conclusion == 'success' }}\n",
        steps: SECRET_ENV,
      }),
    },
    {
      name: 'workflow-run-own-push: a job that reads a secret by name, with no if, is reported',
      rule: 'workflow-run-own-push',
      src: wf({ on: RUN_ON, steps: SECRET_ENV }),
    },
    {
      name: 'workflow-run-own-push: a job that reads a secret by index, with no if, is reported',
      rule: 'workflow-run-own-push',
      also: ['plain-yaml'],
      src: wf({ on: RUN_ON, steps: SECRET_INDEX }),
    },
    {
      name: 'workflow-run-own-push: a job that passes all of the secrets to an expression, with no if, is reported',
      rule: 'workflow-run-own-push',
      also: ['plain-yaml'],
      src: wf({ on: RUN_ON, steps: SECRET_ALL }),
    },
    {
      name: 'workflow-run-own-push: a job that reads a secret through the railway-env action, with no if, is reported',
      rule: 'workflow-run-own-push',
      src: wf({ on: RUN_ON, steps: SECRET_ACTION }),
    },
    {
      name: 'workflow-run-own-push: the second job reads a secret with no if, and is reported',
      rule: 'workflow-run-own-push',
      src:
        wf({ on: RUN_ON, job: `    if: \${{ ${OWN_IF} }}\n`, steps: SECRET_ENV }) +
        SECOND_JOB('', SECRET_ENV),
    },
    {
      name: 'workflow-run-own-push: a job that reads a secret, with all three terms and no checkout, passes',
      rule: null,
      src: wf({ on: RUN_ON, job: `    if: \${{ ${OWN_IF} }}\n`, steps: SECRET_ENV }),
    },
    {
      name: 'workflow-run-own-push: a job that reads a secret through the railway-env action, with all three terms, passes',
      rule: null,
      src: wf({ on: RUN_ON, job: `    if: \${{ ${OWN_IF} }}\n`, steps: SECRET_ACTION }),
    },
    // ---- how the branch term joins ----
    {
      name: 'default-branch-secrets: the master term followed by || a dispatch is reported',
      rule: 'default-branch-secrets',
      src: wf({
        on: DISPATCH,
        job: "    if: github.ref == 'refs/heads/master' || github.event_name == 'workflow_dispatch'\n",
        steps: CHECKOUT + PROD_ENV,
      }),
    },
    {
      name: 'default-branch-secrets: a dispatch || the master term is reported',
      rule: 'default-branch-secrets',
      src: wf({
        on: DISPATCH,
        job: "    if: github.event_name == 'workflow_dispatch' || github.ref == 'refs/heads/master'\n",
        steps: CHECKOUT + PROD_ENV,
      }),
    },
    {
      name: 'default-branch-secrets: a master term inside parentheses, with || outside them, is reported',
      rule: 'default-branch-secrets',
      src: wf({
        on: DISPATCH,
        job:
          "    if: ${{ (github.ref == 'refs/heads/master' && needs.guard.outputs.x == 'true') || " +
          "github.event_name == 'workflow_dispatch' }}\n",
        steps: CHECKOUT + PROD_ENV,
      }),
    },
    {
      name: 'default-branch-secrets: the master term joined to another term by && passes',
      rule: null,
      src: wf({
        on: DISPATCH,
        job: "    if: github.ref == 'refs/heads/master' && needs.guard.outputs.have-prod-url == 'true'\n",
        steps: CHECKOUT + PROD_ENV,
      }),
    },
    {
      name: 'default-branch-secrets: the master term inside ${{ }} with an && term passes',
      rule: null,
      src: wf({
        on: DISPATCH,
        job: "    if: ${{ github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/master' }}\n",
        steps: CHECKOUT + PROD_ENV,
      }),
    },
    // ---- the triggers and the scopes of a pull request ----
    {
      name: 'no-pr-target: the pull_request_target trigger is reported',
      rule: 'no-pr-target',
      src: wf({ on: '  pull_request_target:\n' }),
    },
    {
      name: 'no-pr-target: pull_request_target in an inline list is reported',
      rule: 'no-pr-target',
      src: wf().replace('on:\n  push:\n    branches: [dev]\n', 'on: [push, pull_request_target]\n'),
    },
    {
      name: 'pr-read-only: top-level permissions: write-all in a pull_request workflow is reported',
      rule: 'pr-read-only',
      src: wf({ on: PR, permissions: 'permissions: write-all\n' }),
    },
    {
      name: 'pr-read-only: a top-level contents: write in a pull_request workflow is reported',
      rule: 'pr-read-only',
      src: wf({ on: PR, permissions: 'permissions:\n  contents: write\n' }),
    },
    {
      name: 'pr-read-only: another write scope at the top level, beside a read one, is reported',
      rule: 'pr-read-only',
      src: wf({ on: PR, permissions: 'permissions:\n  contents: read\n  pull-requests: write\n' }),
    },
    {
      name: 'pr-read-only: a flow-mapping permissions with a write scope in a pull_request workflow is reported',
      rule: 'pr-read-only',
      src: wf({ on: PR, permissions: 'permissions: { contents: write }\n' }),
    },
    {
      name: 'pr-read-only: a job-level contents: write in a pull_request workflow is reported',
      rule: 'pr-read-only',
      src: wf({ on: PR, job: '    permissions:\n      contents: write\n' }),
    },
    {
      name: 'pr-read-only: a job-level permissions: write-all in a pull_request workflow is reported',
      rule: 'pr-read-only',
      src: wf({ on: PR, job: '    permissions: write-all\n' }),
    },
    {
      name: 'pr-read-only: contents: write in a workflow with pull_request and push triggers is reported',
      rule: 'pr-read-only',
      src: wf({
        on: PR + '  push:\n    branches: [dev]\n',
        permissions: 'permissions:\n  contents: write\n',
      }),
    },
    {
      name: 'pr-read-only: contents: write in a push-only workflow passes',
      rule: null,
      src: wf({ permissions: 'permissions:\n  contents: write\n' }),
    },
    {
      name: 'pr-read-only: read scopes at both levels in a pull_request workflow pass',
      rule: null,
      src: wf({ on: PR, job: '    permissions:\n      contents: read\n' }),
    },
    // ---- what counts as a secret read ----
    {
      name: 'pr-no-secrets: toJSON(secrets) in an env value of a pull_request workflow is reported',
      rule: 'pr-no-secrets',
      also: ['plain-yaml'],
      src: wf({ on: PR, steps: CHECKOUT + SECRET_ALL }),
    },
    {
      name: 'pr-no-secrets: toJSON(secrets) in a run block of a pull_request workflow is reported',
      rule: 'pr-no-secrets',
      also: ['plain-yaml'],
      src: wf({
        on: PR,
        steps: CHECKOUT + "      - run: |\n          echo '${{ toJSON(secrets) }}'\n",
      }),
    },
    {
      name: 'pr-no-secrets: tojson(secrets) written in lower case is reported',
      rule: 'pr-no-secrets',
      also: ['plain-yaml'],
      src: wf({
        on: PR,
        steps:
          CHECKOUT +
          '      - run: echo ok\n        env:\n          ALL: ${{ tojson( secrets ) }}\n',
      }),
    },
    {
      name: "pr-no-secrets: secrets['X'] in an env value of a pull_request workflow is reported",
      rule: 'pr-no-secrets',
      also: ['plain-yaml'],
      src: wf({ on: PR, steps: CHECKOUT + SECRET_INDEX }),
    },
    {
      name: "pr-no-secrets: secrets['X'] in a run block of a pull_request workflow is reported",
      rule: 'pr-no-secrets',
      also: ['plain-yaml'],
      src: wf({
        on: PR,
        steps: CHECKOUT + '      - run: |\n          echo "${{ secrets[\'X\'] }}"\n',
      }),
    },
    // ---- where a dump may go ----
    {
      name: 'no-dump-artifact: actions/cache with a path, in a workflow that runs pg_dump, is reported',
      rule: 'no-dump-artifact',
      src: wf({
        steps: CHECKOUT + DUMP_STEP + CACHE('actions/cache', '${{ runner.temp }}/out'),
      }),
    },
    {
      name: 'no-dump-artifact: actions/cache/save, in a workflow that runs uat:refresh, is reported',
      rule: 'no-dump-artifact',
      src: wf({
        steps:
          CHECKOUT +
          '      - run: pnpm uat:refresh --commit\n' +
          CACHE('actions/cache/save', '${{ runner.temp }}/out'),
      }),
    },
    {
      name: 'no-dump-artifact: gh release upload, in a workflow that runs pg_dump, is reported',
      rule: 'no-dump-artifact',
      src: wf({
        steps: CHECKOUT + DUMP_STEP + '      - run: gh release upload v1 "$RUNNER_TEMP/x.bin"\n',
      }),
    },
    {
      name: 'no-dump-artifact: gh release upload in the same run block as pg_dump is reported',
      rule: 'no-dump-artifact',
      src: wf({
        steps:
          CHECKOUT +
          '      - run: |\n          pg_dump "$URL" -Fc -f "$RUNNER_TEMP/x.bin"\n' +
          '          gh  release   upload v1 "$RUNNER_TEMP/x.bin"\n',
      }),
    },
    {
      name: 'no-dump-artifact: actions/cache and gh release upload in a workflow that makes no dump pass',
      rule: null,
      src: wf({
        steps:
          CHECKOUT +
          CACHE('actions/cache', '~/.cache/pnpm') +
          '      - run: gh release upload v1 dist.tgz\n',
      }),
    },
    // ---- a job ends ----
    {
      name: 'job-timeout: a job with no timeout-minutes is reported',
      rule: 'job-timeout',
      src: wf({ timeout: null }),
    },
    {
      name: 'job-timeout: a timeout-minutes on a step does not count for the job',
      rule: 'job-timeout',
      src: wf({
        timeout: null,
        steps: CHECKOUT + '      - run: echo ok\n        timeout-minutes: 5\n',
      }),
    },
    {
      name: 'job-timeout: the second job with no timeout-minutes is reported',
      rule: 'job-timeout',
      src: wf() + '  second:\n    runs-on: ubuntu-latest\n    steps:\n' + TAIL,
    },
    {
      name: 'job-timeout: a timeout-minutes on every job passes',
      rule: null,
      src: wf() + SECOND_JOB('', TAIL),
    },
  ]

  // ---- more rules (docs/waves/ci-hardening.md) ----
  // The rule names these fixtures fix: no-secret-argument, unsound-if, known-triggers,
  // known-actions, no-event-in-run, pinned-tools, plain-yaml. A global install through npm
  // keeps the name pinned-cli in every spelling; npx, pnpm, yarn and a download piped into
  // a shell are pinned-tools. The pull_request_target trigger is reported by no-pr-target
  // only. A fixture about an artifact or a cache names an action the known list does not
  // hold, so the loop below judges it on the rule it exercises.
  // The readings these fixtures hold the lint to:
  //   - known-actions accepts a local ./.github/actions/ path, and at job level a local
  //     ./.github/workflows/ reusable workflow; any other local path is a finding.
  //   - no-secret-argument does not judge a command that is a shell builtin used to test or
  //     print ([, [[, test, echo, printf). It judges every other command for an upper-case
  //     $NAME_URL or ${NAME_URL} and for a ${{ secrets... }} expression.
  //   - default-branch-secrets stays a rule for workflow_dispatch workflows. It judges every
  //     job that reads the production secret (by name, by index, toJSON(secrets), secrets:
  //     inherit, or from the workflow-level env) and refuses always() and cancelled() in that if.
  //   - workflow-run-own-push judges a job that reads a secret in any form, that sits under a
  //     workflow-level secret, that checks out any workflow_run.head_* value, or that downloads
  //     the triggering run's artifacts (actions/download-artifact, gh run download). It reads
  //     the terms of the if, not how the if is written (unsound-if does that).
  //   - no-dump-artifact: where a dump is made (pg_dump, uat:refresh, refresh:staging,
  //     refresh-staging.mjs), only the step that makes it and the if: always() step that
  //     removes it name DUMP_FILE or a .dump path.
  const t3 = (
    about: string,
    what: string,
    rule: Rule | null,
    src: string,
    kind?: Kind,
    also?: Rule[]
  ): Case => ({
    name: `${about}: ${what}`,
    rule,
    src,
    kind,
    also,
  })
  const DEFAULT_ON = 'on:\n  push:\n    branches: [dev]\n'
  const MASTER_IF = "    if: github.ref == 'refs/heads/master'\n"
  const OWN_JOB_IF = `    if: \${{ ${OWN_IF} }}\n`
  const TOP_SECRET_ENV = 'env:\n  T: ${{ secrets.SOME_TOKEN }}\n'
  const TOP_PROD_ENV =
    'env:\n  PROD_READONLY_DATABASE_URL: ${{ secrets.PROD_READONLY_DATABASE_URL }}\n'
  const PROD_INDEX =
    "      - run: echo ok\n        env:\n          P: ${{ secrets['PROD_READONLY_DATABASE_URL'] }}\n"
  const callWf = (o: { on?: string; job?: string; extra?: string } = {}): string =>
    'name: fixture\n' +
    `on:\n${o.on ?? '  push:\n    branches: [dev]\n'}` +
    'permissions:\n  contents: read\n' +
    `jobs:\n  call:\n${o.job ?? ''}    uses: ./.github/workflows/reusable.yml\n${o.extra ?? ''}`
  const JOB = (id: string, head: string, steps: string): string =>
    `  ${id}:\n${head}    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    steps:\n${steps}`
  const INHERIT = '    secrets: inherit\n'
  const checkoutWith = (lines: string): string =>
    `      - uses: actions/checkout@${SHA} # v4.2.2\n        with:\n${lines}` +
    '          persist-credentials: false\n'
  const stepRun = (run: string): string => `      - run: ${run}\n`

  // rule 4: the job if is read as its top-level || branches, term by term
  const twoBranchIf = (
    runTerms: string[],
    o: { dispatchFirst?: boolean; tail?: string } = {}
  ): string => {
    const run =
      "(github.event_name == 'workflow_run' &&\n" +
      runTerms.map((t) => `          ${t}`).join(' &&\n') +
      ')'
    const dispatch =
      "(github.event_name == 'workflow_dispatch' &&\n          github.ref == 'refs/heads/dev')"
    const branches = o.dispatchFirst === false ? [run, dispatch] : [dispatch, run]
    return `    if: >-\n      \${{\n        ${branches.join(' ||\n        ')}${o.tail ?? ''}\n      }}\n`
  }
  const without = (needle: string): string[] => RUN_TERMS.filter((t) => !t.includes(needle))
  const replaceTerm = (needle: string, next: string): string[] =>
    RUN_TERMS.map((t) => (t.includes(needle) ? next : t))
  const run4 = (
    what: string,
    rule: Rule | null,
    terms: string[],
    o: { dispatchFirst?: boolean; tail?: string } = {}
  ): Case =>
    t3(
      'workflow-run-own-push',
      what,
      rule,
      wf({ on: RUN_AND_DISPATCH, job: twoBranchIf(terms, o), steps: HEAD_CHECKOUT + TAIL })
    )
  const OWN = 'workflow-run-own-push'

  // rule 5: an if is a bare expression or exactly one ${{ }}
  const COND = "github.ref == 'refs/heads/dev'"
  const TWO_EXPR = "${{ github.ref == 'refs/heads/dev' }} && ${{ github.event_name == 'push' }}"

  // rule 6: every job that reads the production secret is judged
  const GUARDED_SECOND = SECOND_JOB(MASTER_IF, PROD_ENV)

  // rule 8: the step that makes the dump and the step that removes it
  const MAKE_DUMP = (cmd: string): string =>
    `      - run: ${cmd}\n        env:\n          DUMP_FILE: \${{ runner.temp }}/x.dump\n`
  const REMOVE_DUMP = '      - if: always()\n        run: rm -f -- "$DUMP_FILE"\n'
  const REFRESH = 'pnpm --filter @dorado/api refresh:staging --from-env PROD_SOURCE'
  const REFRESH_NODE = 'node api/scripts/refresh-staging.mjs --from-env PROD_SOURCE'
  const DUMP_FLAGS = ' --dump-out "$DUMP_FILE" --commit'

  // rule 12: forms the line reader does not follow
  const withTop = (permissions: string): string => wf({ permissions })
  const ACTION_STEP = (uses: string): string =>
    `name: fixture\ndescription: fixture\nruns:\n  using: composite\n  steps:\n    - uses: ${uses}\n`

  // A property read on the result of a call: the call decides what the term holds.
  const CALL_PROPERTY = 'fromJSON(github.event.workflow_run.head_commit.message).'
  const PROD_COMPUTED_INDEX =
    "      - run: echo ok\n        env:\n          P: ${{ secrets[format('{0}_URL', 'PROD_READONLY_DATABASE')] }}\n"
  // A file whose jobs section the case writes by hand.
  const flowWf = (jobs: string): string =>
    'name: fixture\non:\n  push:\n    branches: [dev]\npermissions:\n  contents: read\n' + jobs
  const SETUP_NODE = (inputs: string): string =>
    `      - uses: actions/setup-node@${SHA} # v4.4.0\n        with:\n          node-version: 24\n${inputs}`
  const CACHE_PNPM = '          cache: pnpm\n'
  // The rule that reports a cache input in a job that reads the production secret.
  const CACHE_RULE: Rule = 'no-dump-artifact'
  // A known action with its inputs written on one line, and pnpm/action-setup with
  // block inputs.
  const SETUP_NODE_WITH = (flow: string): string =>
    `      - uses: actions/setup-node@${SHA} # v4.4.0\n        with: ${flow}\n`
  const PNPM_SETUP = (inputs: string): string =>
    `      - uses: pnpm/action-setup@${SHA} # v4.1.0\n        with:\n${inputs}`
  const SCHEDULE_ON = "  schedule:\n    - cron: '0 9 * * *'\n"
  // A one-line flow mapping for a job id, holding a step that reads the production secret.
  const FLOW_JOB_READING_PROD =
    '{ runs-on: ubuntu-latest, timeout-minutes: 5, steps: [ { run: echo ok, ' +
    'env: { P: "${{ secrets.PROD_READONLY_DATABASE_URL }}" } } ] }'
  // The first of the three terms of an own push, for the cases that write one twice.
  const OWN_FIRST = RUN_TERMS[0]!
  // A guarded dispatch job that reads the production secret, with the given steps.
  const guardedProd = (steps: string): string =>
    wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + steps + PROD_ENV })
  // An expression of three lines in the body of a run block, with `middle` on the second
  // line, and in a folded env value.
  const RUN_EXPR = (middle: string, open = '${{', close = '}}"'): string =>
    `      - run: |\n          echo "${open}\n            ${middle}\n          ${close}\n          echo ok\n`
  // A step with one env value.
  const secretEnv = (value: string): string =>
    `      - run: echo ok\n        env:\n          T: ${value}\n`
  const ENV_EXPR = (middle: string): string =>
    '      - run: echo ok\n        env:\n          DATABASE_URL: >-\n            ${{\n' +
    `              ${middle}\n            }}\n`

  const third: Case[] = [
    // ---- 3: no connection string or secret on a command line of a workflow ----
    t3(
      'no-secret-argument',
      'a *_URL variable passed with --from is reported',
      'no-secret-argument',
      wf({
        steps:
          CHECKOUT +
          '      - run: some-tool --from "$SOURCE_DATABASE_URL" --commit\n' +
          '        env:\n          SOURCE_DATABASE_URL: ${{ secrets.SOURCE_DATABASE_URL }}\n',
      })
    ),
    t3(
      'no-secret-argument',
      'pnpm uat:refresh with --from "$SOURCE_DATABASE_URL" and --dump-out is reported',
      'no-secret-argument',
      wf({
        steps:
          CHECKOUT +
          '      - run: pnpm uat:refresh --from "$SOURCE_DATABASE_URL" --dump-out "$DUMP_FILE" --commit\n' +
          '        env:\n          SOURCE_DATABASE_URL: ${{ secrets.SOURCE_DATABASE_URL }}\n',
      })
    ),
    t3(
      'no-secret-argument',
      'a ${NAME_URL} variable on a continued line of a run block is reported',
      'no-secret-argument',
      wf({
        steps:
          CHECKOUT +
          '      - run: |\n          set -e\n          some-tool \\\n            --url "${STAGING_DATABASE_URL}"\n',
      })
    ),
    t3(
      'no-secret-argument',
      'a secret expression passed as an argument is reported',
      'no-secret-argument',
      wf({ steps: CHECKOUT + stepRun('some-tool --token ${{ secrets.SOME_TOKEN }}') })
    ),
    t3(
      'no-secret-argument',
      'a source named with --from-env, and the secret held in env, passes',
      null,
      wf({
        steps:
          CHECKOUT +
          '      - run: some-tool --from-env SOURCE_DATABASE_URL --commit\n' +
          '        env:\n          SOURCE_DATABASE_URL: ${{ secrets.SOURCE_DATABASE_URL }}\n',
      })
    ),
    t3(
      'no-secret-argument',
      'a test of a *_URL variable and a lower-case local variable pass',
      null,
      wf({
        steps:
          CHECKOUT +
          '      - run: |\n          if [ -z "$PROD_READONLY_DATABASE_URL" ]; then\n' +
          '            echo "PROD_READONLY_DATABASE_URL is not set"\n          fi\n' +
          '          [[ -n "$STAGING_DATABASE_URL" ]] || exit 1\n' +
          '          echo "STAGING_DATABASE_URL=$db_url" >> "$GITHUB_ENV"\n' +
          '          node -e "process.exit(0)" "$db_url"\n',
      })
    ),

    // ---- 4: the job if of a workflow_run workflow, read term by term ----
    run4('the if of deploy-staging, with the dispatch case first, passes', null, RUN_TERMS),
    run4('the if of deploy-staging, with the dispatch case second, passes', null, RUN_TERMS, {
      dispatchFirst: false,
    }),
    run4(
      "the if of deploy-staging without the event == 'push' term is reported",
      OWN,
      without('workflow_run.event')
    ),
    run4(
      'the if of deploy-staging without the head_repository term is reported',
      OWN,
      without('head_repository')
    ),
    run4(
      "the if of deploy-staging without the conclusion == 'success' term is reported",
      OWN,
      without('conclusion')
    ),
    run4(
      "a third case, event_name != 'workflow_dispatch', beside the two is reported",
      OWN,
      RUN_TERMS,
      {
        tail: " ||\n        github.event_name != 'workflow_dispatch'",
      }
    ),
    run4("a third case, event.action == 'completed', beside the two is reported", OWN, RUN_TERMS, {
      tail: " ||\n        github.event.action == 'completed'",
    }),
    run4('a third case, true, beside the two is reported', OWN, RUN_TERMS, {
      tail: ' ||\n        true',
    }),
    run4(
      "a third case, !(event_name == 'workflow_dispatch'), beside the two is reported",
      OWN,
      RUN_TERMS,
      {
        tail: " ||\n        !(github.event_name == 'workflow_dispatch')",
      }
    ),
    run4(
      'a third case, the dispatch comparison inside format(), beside the two is reported',
      OWN,
      RUN_TERMS,
      {
        tail: " ||\n        format('{0}', github.event_name == 'workflow_dispatch')",
      }
    ),
    run4(
      'the head_repository term negated with ! is reported',
      OWN,
      replaceTerm(
        'head_repository',
        '!(github.event.workflow_run.head_repository.full_name == github.repository)'
      )
    ),
    run4(
      "the event == 'push' term negated with ! is reported",
      OWN,
      replaceTerm('workflow_run.event', "!(github.event.workflow_run.event == 'push')")
    ),
    run4(
      'the head_repository term written with != is reported',
      OWN,
      replaceTerm(
        'head_repository',
        'github.event.workflow_run.head_repository.full_name != github.repository'
      )
    ),
    run4(
      "the event == 'push' term inside format() is reported",
      OWN,
      replaceTerm('workflow_run.event', "format('{0}', github.event.workflow_run.event == 'push')")
    ),
    run4(
      'the head_repository term inside contains() is reported',
      OWN,
      replaceTerm(
        'head_repository',
        "contains(github.event.workflow_run.head_repository.full_name == github.repository, 'true')"
      )
    ),
    run4(
      "the event == 'push' term compared again, == 'push' == false, is reported",
      OWN,
      replaceTerm('workflow_run.event', "github.event.workflow_run.event == 'push' == false")
    ),
    run4(
      "the event == 'push' term in parentheses compared with == false is reported",
      OWN,
      replaceTerm('workflow_run.event', "(github.event.workflow_run.event == 'push') == false")
    ),
    run4(
      'the head_repository term followed by == false is reported',
      OWN,
      replaceTerm(
        'head_repository',
        'github.event.workflow_run.head_repository.full_name == github.repository == false'
      )
    ),
    run4(
      "the conclusion == 'success' term followed by == false is reported",
      OWN,
      replaceTerm('conclusion', "github.event.workflow_run.conclusion == 'success' == false")
    ),
    {
      ...run4(
        "the event == 'push' term reached through a property of a fromJSON() result is reported",
        OWN,
        replaceTerm(
          'workflow_run.event',
          `${CALL_PROPERTY}github.event.workflow_run.event == 'push'`
        )
      ),
      also: ['plain-yaml'],
    },
    {
      ...run4(
        'the head_repository term reached through a property of a fromJSON() result is reported',
        OWN,
        replaceTerm(
          'head_repository',
          `${CALL_PROPERTY}github.event.workflow_run.head_repository.full_name == github.repository`
        )
      ),
      also: ['plain-yaml'],
    },
    {
      ...run4(
        "the conclusion == 'success' term reached through a property of a fromJSON() result is reported",
        OWN,
        replaceTerm(
          'conclusion',
          `${CALL_PROPERTY}github.event.workflow_run.conclusion == 'success'`
        )
      ),
      also: ['plain-yaml'],
    },
    run4(
      "a third case, event_name == 'workflow_dispatch' == false, beside the two is reported",
      OWN,
      RUN_TERMS,
      {
        tail: " ||\n        github.event_name == 'workflow_dispatch' == false",
      }
    ),
    {
      ...run4(
        'a third case, the dispatch comparison reached through a property of a fromJSON() result, beside the two is reported',
        OWN,
        RUN_TERMS,
        { tail: ` ||\n        ${CALL_PROPERTY}github.event_name == 'workflow_dispatch'` }
      ),
      also: ['plain-yaml'],
    },
    t3(
      OWN,
      "a ( inside a quoted string is not counted as a bracket, so the top-level || still splits: contains('(', '(') || true is reported",
      OWN,
      wf({
        on: RUN_AND_DISPATCH,
        job: `    if: \${{ github.event_name == 'workflow_dispatch' && contains('(', '(') || true }}\n`,
        steps: HEAD_CHECKOUT + TAIL,
      })
    ),
    t3(
      OWN,
      "a ) inside a quoted string is not counted as a bracket, so the top-level || still splits: contains(')', ')') || true is reported",
      OWN,
      wf({
        on: RUN_AND_DISPATCH,
        job: `    if: \${{ github.event_name == 'workflow_dispatch' && contains(')', ')') || true }}\n`,
        steps: HEAD_CHECKOUT + TAIL,
      })
    ),

    // ---- 5: an if is an expression ----
    t3(
      'unsound-if',
      'a job if as a clip folded block (>) is reported',
      'unsound-if',
      wf({ job: `    if: >\n      \${{ ${COND} }}\n` })
    ),
    t3(
      'unsound-if',
      'a job if as a clip literal block (|) is reported',
      'unsound-if',
      wf({ job: `    if: |\n      \${{ ${COND} }}\n` })
    ),
    t3(
      'unsound-if',
      'a job if as a quoted ${{ }} with a space after it is reported',
      'unsound-if',
      wf({ job: `    if: "\${{ ${COND} }} "\n` })
    ),
    t3(
      'unsound-if',
      'a job if of two ${{ }} joined by && is reported',
      'unsound-if',
      wf({ job: `    if: ${TWO_EXPR}\n` })
    ),
    t3(
      'unsound-if',
      'a step if as a clip folded block (>) is reported',
      'unsound-if',
      wf({ steps: CHECKOUT + `      - if: >\n          \${{ ${COND} }}\n        run: echo ok\n` })
    ),
    t3(
      'unsound-if',
      'a step if of two ${{ }} joined by && is reported',
      'unsound-if',
      wf({ steps: CHECKOUT + `      - if: ${TWO_EXPR}\n        run: echo ok\n` })
    ),
    t3(
      'unsound-if',
      'a clip folded block (>) around the three terms in a workflow_run job that reads a secret is reported',
      'unsound-if',
      wf({ on: RUN_ON, job: `    if: >\n      \${{ ${OWN_IF} }}\n`, steps: SECRET_ENV })
    ),
    t3(
      'unsound-if',
      'a bare expression, one ${{ }}, a quoted ${{ }} and the >- and |- blocks pass',
      null,
      wf({
        job: `    if: ${COND}\n`,
        steps: CHECKOUT + `      - if: \${{ ${COND} }}\n        run: echo ok\n`,
      }) +
        JOB('b', `    if: \${{ ${COND} }}\n`, TAIL) +
        JOB('c', `    if: "\${{ ${COND} }}"\n`, TAIL) +
        JOB('d', `    if: >-\n      \${{ ${COND} }}\n`, TAIL) +
        JOB(
          'e',
          `    if: |-\n      \${{ ${COND} }}\n`,
          `      - if: >-\n          \${{ ${COND} }}\n        run: echo ok\n` +
            `      - if: |-\n          \${{ ${COND} }}\n        run: echo ok\n`
        )
    ),
    t3(
      'unsound-if',
      'the folded >- if of deploy-staging in a workflow_run job passes',
      null,
      wf({ on: RUN_AND_DISPATCH, job: deployIf(), steps: HEAD_CHECKOUT + SECRET_ENV })
    ),

    // ---- 6: a secret read counts wherever it is written ----
    t3(
      OWN,
      'a secret in the workflow-level env and a job with no if is reported',
      OWN,
      wf({ on: RUN_ON, top: TOP_SECRET_ENV, steps: CHECKOUT + TAIL })
    ),
    t3(
      OWN,
      'a secret in the workflow-level env and a job with the three terms passes',
      null,
      wf({ on: RUN_ON, top: TOP_SECRET_ENV, job: OWN_JOB_IF, steps: CHECKOUT + TAIL })
    ),
    t3(
      OWN,
      'a secret in the workflow-level env, a first job with the three terms and a second job with no if, is reported',
      OWN,
      wf({ on: RUN_ON, top: TOP_SECRET_ENV, job: OWN_JOB_IF, steps: CHECKOUT + TAIL }) +
        SECOND_JOB('', TAIL)
    ),
    t3(
      OWN,
      'a job that calls a reusable workflow with secrets: inherit and no if is reported',
      OWN,
      callWf({ on: RUN_ON, extra: INHERIT })
    ),
    t3(
      OWN,
      'a job that calls a reusable workflow with secrets: inherit and the three terms passes',
      null,
      callWf({ on: RUN_ON, job: OWN_JOB_IF, extra: INHERIT })
    ),
    t3(
      'default-branch-secrets',
      'the production secret in the workflow-level env and a job with no if is reported',
      'default-branch-secrets',
      wf({ on: DISPATCH, top: TOP_PROD_ENV, steps: CHECKOUT + TAIL })
    ),
    t3(
      'default-branch-secrets',
      'the production secret in the workflow-level env and a job with the master if passes',
      null,
      wf({ on: DISPATCH, top: TOP_PROD_ENV, job: MASTER_IF, steps: CHECKOUT + TAIL })
    ),
    t3(
      'default-branch-secrets',
      'a first job with the master if and a second job that reads the secret with no if is reported',
      'default-branch-secrets',
      wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + PROD_ENV }) + SECOND_JOB('', PROD_ENV)
    ),
    t3(
      'default-branch-secrets',
      'a second job that reads the secret with an if that holds no master term is reported',
      'default-branch-secrets',
      wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + PROD_ENV }) +
        SECOND_JOB("    if: github.event_name == 'workflow_dispatch'\n", PROD_ENV)
    ),
    t3(
      'default-branch-secrets',
      'two jobs that read the secret, each with the master if, pass',
      null,
      wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + PROD_ENV }) + GUARDED_SECOND
    ),
    t3(
      'default-branch-secrets',
      "the secret read as secrets['NAME'] with no job if is reported",
      'default-branch-secrets',
      wf({ on: DISPATCH, steps: CHECKOUT + PROD_INDEX }),
      undefined,
      ['plain-yaml']
    ),
    t3(
      'default-branch-secrets',
      "the secret read as secrets['NAME'] with the master if is reported as plain-yaml only",
      'plain-yaml',
      wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + PROD_INDEX })
    ),
    t3(
      'default-branch-secrets',
      'the secret read through an index that is computed, with no job if, is reported',
      'default-branch-secrets',
      wf({ on: DISPATCH, steps: CHECKOUT + PROD_COMPUTED_INDEX }),
      undefined,
      ['plain-yaml']
    ),
    t3(
      'default-branch-secrets',
      'the secret read through an index that is computed, with the master if, is reported as plain-yaml only',
      'plain-yaml',
      wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + PROD_COMPUTED_INDEX })
    ),
    t3(
      'default-branch-secrets',
      'the master term followed by == false is reported',
      'default-branch-secrets',
      wf({
        on: DISPATCH,
        job: "    if: github.ref == 'refs/heads/master' == false\n",
        steps: CHECKOUT + PROD_ENV,
      })
    ),
    {
      ...t3(
        'default-branch-secrets',
        'the master term reached through a property of a fromJSON() result is reported',
        'default-branch-secrets',
        wf({
          on: DISPATCH,
          job: "    if: fromJSON(github.event.inputs.payload).github.ref == 'refs/heads/master'\n",
          steps: CHECKOUT + PROD_ENV,
        })
      ),
      also: ['plain-yaml'],
    },
    t3(
      'default-branch-secrets',
      'the master term && a schedule term || a dispatch term is reported',
      'default-branch-secrets',
      wf({
        on: DISPATCH,
        job: "    if: github.ref == 'refs/heads/master' && github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'\n",
        steps: CHECKOUT + PROD_ENV,
      })
    ),
    t3(
      'default-branch-secrets',
      'a dispatch term || a schedule term && the master term is reported',
      'default-branch-secrets',
      wf({
        on: DISPATCH,
        job: "    if: github.event_name == 'workflow_dispatch' || github.event_name == 'schedule' && github.ref == 'refs/heads/master'\n",
        steps: CHECKOUT + PROD_ENV,
      })
    ),
    {
      // The bare word secrets is refused as well as counted as every secret.
      ...t3(
        'default-branch-secrets',
        'all the secrets passed to toJSON(secrets) with no job if is reported',
        'default-branch-secrets',
        wf({ on: DISPATCH, steps: CHECKOUT + SECRET_ALL })
      ),
      also: ['plain-yaml'],
    },
    t3(
      'default-branch-secrets',
      'a job that calls a reusable workflow with secrets: inherit and no if is reported',
      'default-branch-secrets',
      callWf({ on: DISPATCH, extra: INHERIT })
    ),
    t3(
      'default-branch-secrets',
      'a job that calls a reusable workflow with secrets: inherit and the master if passes',
      null,
      callWf({ on: DISPATCH, job: MASTER_IF, extra: INHERIT })
    ),
    t3(
      'default-branch-secrets',
      'always() beside the master term is reported',
      'default-branch-secrets',
      wf({
        on: DISPATCH,
        job: "    if: always() && github.ref == 'refs/heads/master'\n",
        steps: CHECKOUT + PROD_ENV,
      })
    ),
    t3(
      'default-branch-secrets',
      '!cancelled() beside the master term, inside ${{ }}, is reported',
      'default-branch-secrets',
      wf({
        on: DISPATCH,
        job: "    if: ${{ !cancelled() && github.ref == 'refs/heads/master' }}\n",
        steps: CHECKOUT + PROD_ENV,
      })
    ),
    t3(
      'default-branch-secrets',
      'the master term followed by && always() is reported',
      'default-branch-secrets',
      wf({
        on: DISPATCH,
        job: "    if: github.ref == 'refs/heads/master' && always()\n",
        steps: CHECKOUT + PROD_ENV,
      })
    ),
    t3(
      'default-branch-secrets',
      'always() alone is reported',
      'default-branch-secrets',
      wf({ on: DISPATCH, job: '    if: always()\n', steps: CHECKOUT + PROD_ENV })
    ),
    t3(
      'default-branch-secrets',
      'the master if on the job, with an if: always() step that removes a file, passes',
      null,
      wf({
        on: DISPATCH,
        job: MASTER_IF,
        steps:
          CHECKOUT + PROD_ENV + '      - if: always()\n        run: rm -f -- "$RUNNER_TEMP/x"\n',
      })
    ),

    // ---- 7: a workflow_run job that takes the triggering run's code or files ----
    t3(
      OWN,
      'a checkout of workflow_run.head_branch with no if is reported',
      OWN,
      wf({
        on: RUN_ON,
        steps: checkoutWith('          ref: ${{ github.event.workflow_run.head_branch }}\n') + TAIL,
      })
    ),
    t3(
      OWN,
      'a checkout of workflow_run.head_commit.id with no if is reported',
      OWN,
      wf({
        on: RUN_ON,
        steps:
          checkoutWith('          ref: ${{ github.event.workflow_run.head_commit.id }}\n') + TAIL,
      })
    ),
    t3(
      OWN,
      'a checkout of the head repository and head_branch with no if is reported',
      OWN,
      wf({
        on: RUN_ON,
        steps:
          checkoutWith(
            '          repository: ${{ github.event.workflow_run.head_repository.full_name }}\n' +
              '          ref: ${{ github.event.workflow_run.head_branch }}\n'
          ) + TAIL,
      })
    ),
    t3(
      OWN,
      'a checkout of workflow_run.head_branch with the three terms passes',
      null,
      wf({
        on: RUN_ON,
        job: OWN_JOB_IF,
        steps: checkoutWith('          ref: ${{ github.event.workflow_run.head_branch }}\n') + TAIL,
      })
    ),
    t3(
      OWN,
      "a download of the triggering run's artifacts with actions/download-artifact and no if is reported",
      OWN,
      wf({
        on: RUN_ON,
        steps:
          CHECKOUT +
          `      - uses: actions/download-artifact@${SHA} # v4.1.8\n        with:\n` +
          '          run-id: ${{ github.event.workflow_run.id }}\n          github-token: ${{ github.token }}\n',
      })
    ),
    t3(
      OWN,
      "a download of the triggering run's artifacts with gh run download and no if is reported",
      OWN,
      wf({
        on: RUN_ON,
        steps:
          CHECKOUT +
          '      - run: gh run download "$RUN_ID" --dir "$RUNNER_TEMP/in"\n        env:\n' +
          '          RUN_ID: ${{ github.event.workflow_run.id }}\n          GH_TOKEN: ${{ github.token }}\n',
      })
    ),
    t3(
      OWN,
      "a download of the triggering run's artifacts with gh run download and the three terms passes",
      null,
      wf({
        on: RUN_ON,
        job: OWN_JOB_IF,
        steps:
          CHECKOUT +
          '      - run: gh run download "$RUN_ID" --dir "$RUNNER_TEMP/in"\n        env:\n' +
          '          RUN_ID: ${{ github.event.workflow_run.id }}\n          GH_TOKEN: ${{ github.token }}\n',
      })
    ),

    // ---- 8: the dump has two steps ----
    t3(
      'no-dump-artifact',
      'refresh:staging and an upload are reported',
      'no-dump-artifact',
      wf({ steps: CHECKOUT + stepRun(`${REFRESH} --commit`) + UPLOAD('out/') })
    ),
    t3(
      'no-dump-artifact',
      'refresh-staging.mjs and an upload are reported',
      'no-dump-artifact',
      wf({ steps: CHECKOUT + stepRun(`${REFRESH_NODE} --commit`) + UPLOAD('out/') })
    ),
    t3(
      'no-dump-artifact',
      'a third step that prints $DUMP_FILE with base64 is reported',
      'no-dump-artifact',
      wf({
        steps:
          CHECKOUT + MAKE_DUMP(REFRESH + DUMP_FLAGS) + REMOVE_DUMP + stepRun('base64 "$DUMP_FILE"'),
      })
    ),
    t3(
      'no-dump-artifact',
      'a third step that sends $DUMP_FILE with curl -T is reported',
      'no-dump-artifact',
      wf({
        steps:
          CHECKOUT +
          MAKE_DUMP(REFRESH + DUMP_FLAGS) +
          REMOVE_DUMP +
          stepRun('curl -T "$DUMP_FILE" https://example.org/in'),
      })
    ),
    t3(
      'no-dump-artifact',
      'a third step that publishes $DUMP_FILE with gh gist create is reported',
      'no-dump-artifact',
      wf({
        steps:
          CHECKOUT +
          MAKE_DUMP(REFRESH + DUMP_FLAGS) +
          REMOVE_DUMP +
          stepRun('gh gist create "$DUMP_FILE"'),
      })
    ),
    t3(
      'no-dump-artifact',
      'a third step that adds a .dump path with git add is reported',
      'no-dump-artifact',
      wf({
        steps:
          CHECKOUT +
          MAKE_DUMP(REFRESH_NODE + DUMP_FLAGS) +
          REMOVE_DUMP +
          stepRun('git add "$RUNNER_TEMP/x.dump"'),
      })
    ),
    t3(
      'no-dump-artifact',
      'a third step that names ${DUMP_FILE} in braces is reported',
      'no-dump-artifact',
      wf({
        steps:
          CHECKOUT +
          MAKE_DUMP(REFRESH + DUMP_FLAGS) +
          REMOVE_DUMP +
          stepRun('ls -l "${DUMP_FILE}"'),
      })
    ),
    t3(
      'no-dump-artifact',
      'a third step with no if that names $DUMP_FILE only to remove it is reported',
      'no-dump-artifact',
      wf({
        steps:
          CHECKOUT +
          MAKE_DUMP(REFRESH + DUMP_FLAGS) +
          REMOVE_DUMP +
          stepRun('rm -f -- "$DUMP_FILE"'),
      })
    ),
    t3(
      'no-dump-artifact',
      'a removing step with no if, and no if: always() step, is reported',
      'no-dump-artifact',
      wf({ steps: CHECKOUT + MAKE_DUMP(REFRESH + DUMP_FLAGS) + stepRun('rm -f -- "$DUMP_FILE"') })
    ),
    t3(
      'no-dump-artifact',
      'a step with if: success() that names $DUMP_FILE only to remove it is reported',
      'no-dump-artifact',
      wf({
        steps:
          CHECKOUT +
          MAKE_DUMP(REFRESH + DUMP_FLAGS) +
          '      - if: success()\n        run: rm -f -- "$DUMP_FILE"\n',
      })
    ),
    t3(
      'no-dump-artifact',
      'the step that makes the dump and the if: always() step that removes it pass',
      null,
      wf({ steps: CHECKOUT + MAKE_DUMP(REFRESH + DUMP_FLAGS) + REMOVE_DUMP })
    ),
    t3(
      'no-dump-artifact',
      'refresh-staging.mjs, the removing step and a later step that names no dump pass',
      null,
      wf({
        steps: CHECKOUT + MAKE_DUMP(REFRESH_NODE + DUMP_FLAGS) + REMOVE_DUMP + stepRun('echo done'),
      })
    ),
    t3(
      'no-dump-artifact',
      'a step that names $DUMP_FILE in a workflow that makes no dump passes',
      null,
      wf({ steps: CHECKOUT + stepRun('echo "$DUMP_FILE"') })
    ),

    // ---- 9: known triggers, known actions ----
    ...['issue_comment', 'issues', 'discussion', 'fork', 'watch'].map((name) =>
      t3(
        'known-triggers',
        `the ${name} trigger is reported`,
        'known-triggers',
        wf({ on: `  ${name}:\n` })
      )
    ),
    t3(
      'known-triggers',
      'issue_comment in an inline list beside push is reported',
      'known-triggers',
      wf().replace(DEFAULT_ON, 'on: [push, issue_comment]\n')
    ),
    t3(
      'known-triggers',
      'a single trigger written as a plain value, watch, is reported',
      'known-triggers',
      wf().replace(DEFAULT_ON, 'on: watch\n')
    ),
    t3(
      'known-triggers',
      'push, pull_request, workflow_run, workflow_dispatch and schedule pass',
      null,
      wf({
        on:
          '  push:\n    branches: [dev]\n  pull_request:\n' +
          RUN_ON +
          DISPATCH +
          "  schedule:\n    - cron: '0 9 * * *'\n",
      })
    ),
    t3(
      'known-triggers',
      'an inline list of push and pull_request passes',
      null,
      wf().replace(DEFAULT_ON, 'on: [push, pull_request]\n')
    ),
    t3(
      'known-actions',
      'a third-party action pinned by commit id is reported',
      'known-actions',
      wf({ steps: CHECKOUT + `      - uses: acme/deploy-action@${SHA} # v1.0.0\n` })
    ),
    t3(
      'known-actions',
      'actions/upload-artifact pinned by commit id is reported',
      'known-actions',
      wf({ steps: CHECKOUT + UPLOAD('out/') })
    ),
    t3(
      'known-actions',
      'actions/cache pinned by commit id is reported',
      'known-actions',
      wf({ steps: CHECKOUT + CACHE('actions/cache', '~/.cache/x') })
    ),
    t3(
      'known-actions',
      'actions/download-artifact pinned by commit id is reported',
      'known-actions',
      wf({
        steps:
          CHECKOUT +
          `      - uses: actions/download-artifact@${SHA} # v4.1.8\n        with:\n          name: x\n`,
      })
    ),
    t3(
      'known-actions',
      'a name that starts like a known action, actions/setup-node-extra, is reported',
      'known-actions',
      wf({ steps: CHECKOUT + `      - uses: actions/setup-node-extra@${SHA} # v1.0.0\n` })
    ),
    t3(
      'known-actions',
      'a local path outside .github/actions/ is reported',
      'known-actions',
      wf({ steps: CHECKOUT + '      - uses: ./scripts/run-it\n' })
    ),
    t3(
      'known-actions',
      'a third-party action in a composite action file is reported',
      'known-actions',
      ACTION_STEP(`acme/deploy-action@${SHA} # v1.0.0`),
      'action'
    ),
    t3(
      'known-actions',
      'actions/checkout, actions/setup-node, pnpm/action-setup and a local action pass',
      null,
      wf({
        steps:
          CHECKOUT +
          `      - uses: actions/setup-node@${SHA} # v4.4.0\n        with:\n          node-version: 24\n` +
          `      - uses: pnpm/action-setup@${SHA} # v4.4.0\n        with:\n          version: 10.29.3\n` +
          '      - uses: ./.github/actions/railway-env\n        with:\n          railway-token: x\n',
      })
    ),
    t3(
      'known-actions',
      'a composite action file that uses actions/setup-node passes',
      null,
      ACTION_STEP(`actions/setup-node@${SHA} # v4.4.0`),
      'action'
    ),

    // ---- 10: no event text in a script ----
    t3(
      'no-event-in-run',
      'a pull request title in an inline run is reported',
      'no-event-in-run',
      wf({ on: PR, steps: CHECKOUT + stepRun('echo "${{ github.event.pull_request.title }}"') })
    ),
    t3(
      'no-event-in-run',
      'an issue title in an inline run is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + stepRun('echo "${{ github.event.issue.title }}"') })
    ),
    t3(
      'no-event-in-run',
      'github.head_ref in the body of a run block is reported',
      'no-event-in-run',
      wf({
        steps:
          CHECKOUT +
          '      - run: |\n          set -e\n          git switch "${{ github.head_ref }}"\n',
      })
    ),
    t3(
      'no-event-in-run',
      'a ${{ }} written with no space after the braces is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + stepRun('echo ${{github.event.pull_request.title}}') })
    ),
    t3(
      'no-event-in-run',
      'github.event read inside a function call is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + stepRun('echo "${{ format(\'{0}\', github.event.issue.title) }}"') })
    ),
    t3(
      'no-event-in-run',
      'an event value in a run line of a composite action file is reported',
      'no-event-in-run',
      ACTION('echo "${{ github.event.issue.title }}"'),
      'action'
    ),
    t3(
      'no-event-in-run',
      'the same value passed through env passes',
      null,
      wf({
        on: PR,
        steps:
          CHECKOUT +
          '      - run: echo "$TITLE $HEAD"\n        env:\n' +
          '          TITLE: ${{ github.event.pull_request.title }}\n          HEAD: ${{ github.head_ref }}\n',
      })
    ),
    t3(
      'no-event-in-run',
      'github.event_name, github.sha and github.ref in a run line pass',
      null,
      wf({
        steps:
          CHECKOUT + stepRun('echo "${{ github.event_name }} ${{ github.sha }} ${{ github.ref }}"'),
      })
    ),
    t3(
      'no-event-in-run',
      'github.event in an if and in with: passes',
      null,
      wf({ on: RUN_ON, job: OWN_JOB_IF, steps: HEAD_CHECKOUT + TAIL })
    ),

    // ---- 11: a tool is installed at an exact version ----
    t3(
      'pinned-tools',
      'npx -y with no version is reported',
      'pinned-tools',
      wf({ steps: CHECKOUT + stepRun('npx -y some-tool --version') })
    ),
    t3(
      'pinned-tools',
      'npx with @latest is reported',
      'pinned-tools',
      wf({ steps: CHECKOUT + stepRun('npx some-tool@latest --version') })
    ),
    t3(
      'pinned-tools',
      'pnpm add -g with no version is reported',
      'pinned-tools',
      wf({ steps: CHECKOUT + stepRun('pnpm add -g some-tool') })
    ),
    t3(
      'pinned-tools',
      'pnpm add --global with a range is reported',
      'pinned-tools',
      wf({ steps: CHECKOUT + stepRun('pnpm add --global some-tool@^1.2.0') })
    ),
    t3(
      'pinned-tools',
      'yarn global add with no version is reported',
      'pinned-tools',
      wf({ steps: CHECKOUT + stepRun('yarn global add some-tool') })
    ),
    t3(
      'pinned-tools',
      'pnpm dlx with no version is reported',
      'pinned-tools',
      wf({ steps: CHECKOUT + stepRun('pnpm dlx some-tool run') })
    ),
    t3(
      'pinned-tools',
      'a download piped into sh is reported',
      'pinned-tools',
      wf({ steps: CHECKOUT + stepRun('curl -fsSL https://example.org/install.sh | sh') })
    ),
    t3(
      'pinned-tools',
      'a download piped into sudo bash on a continued line is reported',
      'pinned-tools',
      wf({
        steps:
          CHECKOUT +
          '      - run: |\n          curl -fsSL https://example.org/install.sh \\\n            | sudo bash -s -- --yes\n',
      })
    ),
    t3(
      'pinned-tools',
      'wget -qO- piped into bash is reported',
      'pinned-tools',
      wf({ steps: CHECKOUT + stepRun('wget -qO- https://example.org/install.sh | bash') })
    ),
    t3(
      'pinned-cli',
      'npm --global install with no version, the flag before the verb, is reported',
      'pinned-cli',
      wf({ steps: CHECKOUT + stepRun('npm --global install some-tool') })
    ),
    t3(
      'pinned-cli',
      'npm install --global with no version is reported',
      'pinned-cli',
      wf({ steps: CHECKOUT + stepRun('npm install --global some-tool') })
    ),
    t3(
      'pinned-cli',
      'npm -g install with a range is reported',
      'pinned-cli',
      wf({ steps: CHECKOUT + stepRun('npm -g install some-tool@^1.0.0') })
    ),
    t3(
      'pinned-tools',
      'exact versions through npx, pnpm and yarn, and a download that is not run, pass',
      null,
      wf({
        steps:
          CHECKOUT +
          stepRun('npm i -g @railway/cli@5.81.1') +
          stepRun('npx some-tool@1.2.3 --version') +
          stepRun('npx -y @scope/some-tool@1.2.3 run') +
          stepRun('pnpm dlx some-tool@1.2.3 run') +
          stepRun('pnpm add -g some-tool@1.2.3') +
          stepRun('yarn global add some-tool@1.2.3') +
          stepRun('npm --global install some-tool@1.2.3') +
          stepRun('curl -fsSL https://example.org/a.tgz -o "$RUNNER_TEMP/a.tgz"') +
          stepRun('pnpm install --frozen-lockfile') +
          stepRun('pnpm --filter @dorado/api lint:db'),
      })
    ),
    t3(
      'pinned-tools',
      'a key downloaded and piped into apt-key, as refresh-staging.yml does, passes',
      null,
      wf({
        steps:
          CHECKOUT +
          '      - run: |\n          wget -q -O - https://example.org/key.asc \\\n' +
          '            | sudo apt-key add - > /dev/null\n',
      })
    ),

    // ---- 12: forms the line reader does not follow ----
    t3(
      'plain-yaml',
      'an anchor and an alias in an env block are reported',
      'plain-yaml',
      wf({
        steps:
          CHECKOUT +
          '      - run: echo ok\n        env:\n          A: &one write\n          B: *one\n',
      })
    ),
    t3(
      'plain-yaml',
      'an anchor with no alias is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env:\n          A: &one write\n' })
    ),
    t3(
      'plain-yaml',
      'an alias with no anchor is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env:\n          B: *one\n' })
    ),
    t3(
      'plain-yaml',
      'a list of steps defined with an anchor and reused by an alias is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + TAIL }).replace('    steps:\n', '    steps: &common\n') +
        '  second:\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    steps: *common\n'
    ),
    t3(
      'plain-yaml',
      'a merge key with an alias is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env:\n          <<: *defaults\n' })
    ),
    t3(
      'plain-yaml',
      'an alias as the value of run is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: *cmd\n' })
    ),
    t3(
      'plain-yaml',
      'an anchor at the start of the value of run is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: &cmd echo ok\n' })
    ),
    t3(
      'plain-yaml',
      'a * and a & after the first word of a run value pass',
      null,
      wf({ steps: CHECKOUT + '      - run: echo *.txt & echo done\n' })
    ),
    t3(
      'plain-yaml',
      'a trigger list that closes on the next line is reported',
      'plain-yaml',
      wf().replace(DEFAULT_ON, 'on: [push,\n  pull_request]\n')
    ),
    t3(
      'plain-yaml',
      'a flow mapping that closes on the next line is reported',
      'plain-yaml',
      withTop('permissions: { contents: read,\n    id-token: write }\n')
    ),
    t3(
      'plain-yaml',
      'a ${{ that closes on the next line in a run block is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps:
          CHECKOUT + '      - run: |\n          echo "${{\n            secrets.SOME_TOKEN }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'a ${{ that closes on the next line in a folded env value is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps:
          CHECKOUT +
          '      - run: echo ok\n        env:\n          T: >-\n            ${{\n            secrets.SOME_TOKEN }}\n',
      })
    ),
    t3(
      'plain-yaml',
      'the multi-line >- if of deploy-staging, a one-line list and an empty mapping pass',
      null,
      wf({
        on: RUN_AND_DISPATCH,
        permissions: 'permissions: {}\n',
        job: deployIf(),
        steps: HEAD_CHECKOUT + TAIL,
      })
    ),
    t3(
      'plain-yaml',
      'brackets and braces inside a run block pass',
      null,
      wf({
        steps:
          CHECKOUT +
          '      - run: |\n          if [ -f x ] && [[ -d y ]]; then echo "a ${{ github.sha }} {b}"; fi\n',
      })
    ),

    // ---- 14: more fixtures for forms the lint already reads ----
    t3(
      'pr-no-secrets',
      'a job that calls a reusable workflow with secrets: inherit, in a pull_request workflow, is reported',
      'pr-no-secrets',
      callWf({ on: PR, extra: INHERIT })
    ),
    t3(
      'no-dump-artifact',
      'gh release create, in a workflow that runs pg_dump, is reported',
      'no-dump-artifact',
      wf({
        steps: CHECKOUT + DUMP_STEP + '      - run: gh release create v1 "$RUNNER_TEMP/x.bin"\n',
      })
    ),
    t3(
      'no-dump-artifact',
      'gh release create in a workflow that makes no dump passes',
      null,
      wf({ steps: CHECKOUT + stepRun('gh release create v1 dist.tgz') })
    ),
    t3(
      'job-timeout',
      'a job that calls a reusable workflow and holds no timeout-minutes passes',
      null,
      callWf()
    ),

    // ---- the forms around the ones above ----
    t3(
      'known-actions',
      'a local path that leaves .github/actions/ through .. is reported',
      'known-actions',
      wf({ steps: CHECKOUT + '      - uses: ./.github/actions/../../scripts/run-it\n' })
    ),
    t3(
      'known-actions',
      'a local reusable workflow in a step is reported',
      'known-actions',
      wf({ steps: CHECKOUT + '      - uses: ./.github/workflows/reusable.yml\n' })
    ),
    t3(
      'pinned-cli',
      'sudo npm i -g with no version is reported',
      'pinned-cli',
      wf({ steps: CHECKOUT + stepRun('sudo npm i -g some-tool') })
    ),
    t3(
      'pinned-tools',
      'npx --package with a range is reported',
      'pinned-tools',
      wf({ steps: CHECKOUT + stepRun('npx --package some-tool@^1.0.0 some-bin') })
    ),
    t3(
      'pinned-tools',
      'yarn dlx with no version is reported',
      'pinned-tools',
      wf({ steps: CHECKOUT + stepRun('yarn dlx some-tool run') })
    ),
    t3(
      'pinned-tools',
      'a script fetched into sh -c is reported',
      'pinned-tools',
      wf({ steps: CHECKOUT + stepRun('sh -c "$(curl -fsSL https://example.org/install.sh)"') })
    ),
    t3(
      'pinned-tools',
      'npx -p and npx --package= with an exact version, and a binary that npx runs, pass',
      null,
      wf({
        steps:
          CHECKOUT +
          stepRun('npx -p some-tool@1.2.3 some-bin --version') +
          stepRun('npx --package=some-tool@1.2.3 some-bin --version'),
      })
    ),
    t3(
      'no-secret-argument',
      'a *_URL variable set in front of a command, not passed as an argument, passes',
      null,
      wf({ steps: CHECKOUT + stepRun('SOURCE_URL="$SOURCE_URL" some-tool --from-env SOURCE_URL') })
    ),
    t3(
      'plain-yaml',
      'a * and a & inside quoted text pass',
      null,
      wf({ steps: CHECKOUT + '      - name: "a note: *one, &two"\n        run: echo ok\n' })
    ),
    t3(
      'pinned-tools',
      'npx --package=<spec> with a range is reported',
      'pinned-tools',
      wf({ steps: CHECKOUT + stepRun('npx --package=some-tool@^1.0.0 some-bin') })
    ),
    t3(
      'no-dump-artifact',
      'an if: always() step that removes the dump and then prints it is reported',
      'no-dump-artifact',
      wf({
        steps:
          CHECKOUT +
          MAKE_DUMP(REFRESH + DUMP_FLAGS) +
          '      - if: always()\n        run: |\n          rm -f -- "$DUMP_FILE"\n          base64 "$DUMP_FILE"\n',
      })
    ),

    // ---- a job and a step are block mappings ----
    t3(
      'plain-yaml',
      'a step written as a flow mapping with run and env is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - { run: echo ok, env: { A: b } }\n' })
    ),
    t3(
      'plain-yaml',
      'a step written as a flow mapping with uses is reported',
      'plain-yaml',
      wf({
        steps:
          CHECKOUT + `      - { uses: actions/setup-node@${SHA}, with: { node-version: 24 } }\n`,
      })
    ),
    t3(
      'plain-yaml',
      'jobs written as a flow mapping is reported',
      'plain-yaml',
      flowWf('jobs: { build: { runs-on: ubuntu-latest, timeout-minutes: 10 } }\n')
    ),
    t3(
      'plain-yaml',
      'a job id whose value is a flow mapping is reported',
      'plain-yaml',
      flowWf('jobs:\n  build: { runs-on: ubuntu-latest, timeout-minutes: 10 }\n')
    ),
    t3(
      'plain-yaml',
      'steps written as a flow sequence of flow mappings is reported',
      'plain-yaml',
      flowWf(
        'jobs:\n  build:\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n' +
          '    steps: [ { run: echo ok }, { run: echo two } ]\n'
      )
    ),
    t3(
      'plain-yaml',
      'a flow mapping as an item of a matrix include list is reported',
      'plain-yaml',
      wf({
        job: '    strategy:\n      matrix:\n        include:\n          - { os: ubuntu-latest }\n',
      })
    ),
    t3(
      'plain-yaml',
      'a one-line flow mapping as the value of with, env and matrix, and one-line lists, pass',
      null,
      wf({
        job: '    strategy:\n      matrix: { os: [ubuntu-latest] }\n',
        steps:
          CHECKOUT +
          `      - uses: actions/setup-node@${SHA} # v4.4.0\n        with: { node-version: 24 }\n` +
          '      - run: echo ok\n        env: { A: b }\n',
      })
    ),
    t3(
      'plain-yaml',
      'one-line branch and type lists in the triggers pass',
      null,
      wf({
        on:
          '  push:\n    branches: [dev, master]\n' +
          RUN_ON.replace('[check]', '[check]\n    branches: [dev]'),
      })
    ),
    t3(
      'no-persisted-token',
      'persist-credentials: false inside a one-line with: { } on a checkout is not read, and is reported',
      'no-persisted-token',
      wf({
        steps:
          `      - uses: actions/checkout@${SHA} # v4.2.2\n        with: { persist-credentials: false }\n` +
          TAIL,
      })
    ),

    // ---- the job that reads the production secret saves no cache ----
    t3(
      CACHE_RULE,
      'a job that reads the production secret and sets cache: pnpm on actions/setup-node is reported',
      CACHE_RULE,
      wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + SETUP_NODE(CACHE_PNPM) + PROD_ENV })
    ),
    t3(
      CACHE_RULE,
      'the same job with no cache input passes',
      null,
      wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + SETUP_NODE('') + PROD_ENV })
    ),
    t3(
      CACHE_RULE,
      'cache: pnpm in a job that reads no production secret passes',
      null,
      wf({ on: DISPATCH, steps: CHECKOUT + SETUP_NODE(CACHE_PNPM) + SECRET_ENV })
    ),
    t3(
      CACHE_RULE,
      'cache: pnpm in a push workflow that reads no secret passes',
      null,
      wf({ steps: CHECKOUT + SETUP_NODE(CACHE_PNPM) })
    ),
    t3(
      CACHE_RULE,
      'cache: pnpm in a job beside the production secret in the workflow-level env is reported',
      CACHE_RULE,
      wf({
        on: DISPATCH,
        top: TOP_PROD_ENV,
        job: MASTER_IF,
        steps: CHECKOUT + SETUP_NODE(CACHE_PNPM) + TAIL,
      })
    ),
    t3(
      CACHE_RULE,
      'cache: pnpm in a job that reads the production secret through an index is reported',
      CACHE_RULE,
      wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + SETUP_NODE(CACHE_PNPM) + PROD_INDEX }),
      undefined,
      ['plain-yaml']
    ),
    t3(
      CACHE_RULE,
      'cache: pnpm in a first job, with the production secret read by a second job that has no cache, passes',
      null,
      wf({ on: DISPATCH, steps: CHECKOUT + SETUP_NODE(CACHE_PNPM) }) +
        SECOND_JOB(MASTER_IF, CHECKOUT + PROD_ENV)
    ),
    t3(
      CACHE_RULE,
      'cache: pnpm in a second job that reads the production secret is reported',
      CACHE_RULE,
      wf({ on: DISPATCH, steps: CHECKOUT + SETUP_NODE(CACHE_PNPM) }) +
        SECOND_JOB(MASTER_IF, CHECKOUT + SETUP_NODE(CACHE_PNPM) + PROD_ENV)
    ),

    // ---- a flow value never starts a line ----
    t3(
      'plain-yaml',
      'a step that is only a dash, with its flow mapping on the next line, is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      -\n        { uses: someone/thing@main }\n' })
    ),
    t3(
      'plain-yaml',
      'a step that is only a dash and a comment, with its flow mapping on the next line, is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - # the next step\n        { uses: someone/thing@main }\n' })
    ),
    t3(
      'plain-yaml',
      'a step of a composite action that is only a dash, with its flow mapping on the next line, is reported',
      'plain-yaml',
      'name: fixture\ndescription: fixture\nruns:\n  using: composite\n  steps:\n    -\n      { uses: someone/thing@main }\n',
      'action'
    ),
    t3(
      'plain-yaml',
      'steps with a flow sequence of steps on the next line is reported',
      'plain-yaml',
      flowWf(
        'jobs:\n  build:\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    steps:\n' +
          '      [ { uses: someone/thing@main } ]\n'
      )
    ),
    t3(
      'plain-yaml',
      'jobs with a flow mapping of jobs on the next line, one job reading the production secret with no if, is reported',
      'plain-yaml',
      'name: fixture\non:\n  workflow_dispatch:\npermissions:\n  contents: read\njobs:\n' +
        '  { build: { runs-on: ubuntu-latest, timeout-minutes: 10, steps: [ { run: echo ok, ' +
        'env: { P: "${{ secrets.PROD_READONLY_DATABASE_URL }}" } } ] } }\n'
    ),
    // The reader does not read the inside of a flow mapping, so it finds no timeout-minutes in
    // this job and job-timeout also reports it, beside plain-yaml.
    {
      name: 'plain-yaml: a job id with the flow mapping of the job on the next line is reported',
      rule: 'plain-yaml',
      also: ['job-timeout'],
      src: flowWf(
        'jobs:\n  build:\n    { runs-on: ubuntu-latest, timeout-minutes: 10, steps: [ { run: echo ok } ] }\n'
      ),
    },
    t3(
      'plain-yaml',
      'a line of a run block that starts with { or [ or is only a dash passes, and so does the body of a folded value',
      null,
      wf({
        steps:
          CHECKOUT +
          "      - run: |\n          cat <<'EOF'\n          {\n          [ one, two ]\n          -\n          EOF\n" +
          '        env:\n          NOTE: >-\n            [ a note\n            -\n            { another }\n',
      })
    ),
    t3(
      'plain-yaml',
      'a list of plain values under branches, written as a block, passes',
      null,
      wf({ on: '  push:\n    branches:\n      - dev\n      - master\n' })
    ),

    // ---- a tag is refused ----
    t3(
      'plain-yaml',
      'a step with a !!map tag before its flow mapping is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - !!map { uses: someone/thing@main }\n' })
    ),
    t3(
      'plain-yaml',
      'jobs with a !!map tag before its flow mapping is reported',
      'plain-yaml',
      flowWf('jobs: !!map { build: { runs-on: ubuntu-latest, timeout-minutes: 10 } }\n')
    ),
    t3(
      'plain-yaml',
      'steps with a !!seq tag before its flow sequence is reported',
      'plain-yaml',
      flowWf(
        'jobs:\n  build:\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n' +
          '    steps: !!seq [ { run: echo ok } ]\n'
      )
    ),
    t3(
      'plain-yaml',
      'a named tag on a plain value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - name: !foo hello\n        run: echo ok\n' })
    ),
    t3(
      'plain-yaml',
      'a ! inside an expression, a quoted value that starts with ! and a run block line that starts with ! pass',
      null,
      wf({
        job: '    if: ${{ !cancelled() }}\n',
        steps:
          CHECKOUT +
          '      - if: ${{ !cancelled() }}\n        run: echo ok\n' +
          '      - name: "!important"\n        run: echo ok\n' +
          "      - name: '!note'\n        run: echo ok\n" +
          '      - run: |\n          ! grep -q nothing README.md\n          echo ok\n',
      })
    ),
    t3(
      'plain-yaml',
      'a quoted list item that starts with ! under branches passes',
      null,
      wf({ on: "  push:\n    branches:\n      - dev\n      - '!dev-*'\n" })
    ),

    // ---- a cache input written in a one-line with ----
    t3(
      CACHE_RULE,
      'cache: pnpm in a one-line with on actions/setup-node, in a job that reads the production secret, is reported',
      CACHE_RULE,
      guardedProd(CHECKOUT + SETUP_NODE_WITH('{ node-version: 24, cache: pnpm }'))
    ),
    t3(
      CACHE_RULE,
      'cache: pnpm first in a one-line with on actions/setup-node, in a job that reads the production secret, is reported',
      CACHE_RULE,
      guardedProd(CHECKOUT + SETUP_NODE_WITH('{ cache: pnpm, node-version: 24 }'))
    ),
    t3(
      CACHE_RULE,
      'the same one-line with and no cache input passes',
      null,
      guardedProd(CHECKOUT + SETUP_NODE_WITH('{ node-version: 24 }'))
    ),
    t3(
      CACHE_RULE,
      'cache-dependency-path alone in a one-line with passes',
      null,
      guardedProd(
        CHECKOUT + SETUP_NODE_WITH('{ node-version: 24, cache-dependency-path: pnpm-lock.yaml }')
      )
    ),
    t3(
      CACHE_RULE,
      'cache: pnpm in a one-line with, in a job that reads no production secret, passes',
      null,
      wf({
        on: DISPATCH,
        steps: CHECKOUT + SETUP_NODE_WITH('{ node-version: 24, cache: pnpm }') + SECRET_ENV,
      })
    ),
    {
      // A quoted key is refused, and the cache input is found in that spelling too.
      name: `${CACHE_RULE}: a quoted cache key in a one-line with, in a job that reads the production secret, is reported`,
      rule: CACHE_RULE,
      also: ['plain-yaml'],
      src: guardedProd(CHECKOUT + SETUP_NODE_WITH('{ node-version: 24, "cache": pnpm }')),
    },
    t3(
      CACHE_RULE,
      'the text cache: pnpm inside a quoted value of a one-line with passes',
      null,
      guardedProd(CHECKOUT + SETUP_NODE_WITH('{ node-version: "24, cache: pnpm" }'))
    ),

    // ---- an if read through every level of ||, and a term inside a call ----
    t3(
      OWN,
      'a group in brackets that holds a || with a true branch, beside the dispatch term, is reported',
      OWN,
      wf({
        on: RUN_AND_DISPATCH,
        job: `    if: \${{ (${OWN_IF} && ${OWN_FIRST} || true) || github.event_name == 'workflow_dispatch' }}\n`,
        steps: HEAD_CHECKOUT + SECRET_ENV,
      })
    ),
    t3(
      OWN,
      'the dispatch term beside a group in brackets that holds a || with a true branch is reported',
      OWN,
      wf({
        on: RUN_AND_DISPATCH,
        job: `    if: \${{ github.event_name == 'workflow_dispatch' || (${OWN_IF} && ${OWN_FIRST} || true) }}\n`,
        steps: HEAD_CHECKOUT + SECRET_ENV,
      })
    ),
    t3(
      OWN,
      'the three own-push terms joined by && between two true terms inside the arguments of two calls are reported',
      OWN,
      wf({
        on: RUN_ON,
        job: `    if: \${{ contains(format('{0}', true && ${OWN_IF} && true), 'e') }}\n`,
        steps: HEAD_CHECKOUT + SECRET_ENV,
      })
    ),
    t3(
      'default-branch-secrets',
      'the master term joined by && between two true terms inside the arguments of two calls is reported',
      'default-branch-secrets',
      wf({
        on: DISPATCH,
        job: "    if: ${{ contains(format('{0}', true && github.ref == 'refs/heads/master' && true), 'e') }}\n",
        steps: CHECKOUT + PROD_ENV,
      })
    ),

    // ---- the second job id, every trigger, every known action, every value of cache ----
    t3(
      'plain-yaml',
      'a second job id whose value is a flow mapping, after a guarded first job, is reported',
      'plain-yaml',
      wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + PROD_ENV }) +
        `  second: ${FLOW_JOB_READING_PROD}\n`
    ),
    t3(
      CACHE_RULE,
      'cache: pnpm on actions/setup-node in a workflow that only has a schedule trigger, in a job that reads the production secret, is reported',
      CACHE_RULE,
      wf({ on: SCHEDULE_ON, steps: CHECKOUT + SETUP_NODE(CACHE_PNPM) + PROD_ENV })
    ),
    t3(
      CACHE_RULE,
      'cache: true on pnpm/action-setup, in a job that reads the production secret, is reported',
      CACHE_RULE,
      guardedProd(CHECKOUT + PNPM_SETUP('          cache: true\n'))
    ),
    t3(
      CACHE_RULE,
      'cache: npm on actions/setup-node, in a job that reads the production secret, is reported',
      CACHE_RULE,
      guardedProd(CHECKOUT + SETUP_NODE('          cache: npm\n'))
    ),
    t3(
      CACHE_RULE,
      'pnpm/action-setup with no cache input, in a job that reads the production secret, passes',
      null,
      guardedProd(CHECKOUT + PNPM_SETUP('          version: 10\n'))
    ),

    // ---- a merge key ----
    t3(
      'plain-yaml',
      'a merge key with an alias at the level of a job is reported',
      'plain-yaml',
      wf({ job: '    <<: *x\n' })
    ),
    t3(
      'plain-yaml',
      'a merge key with a one-line flow mapping at the level of a job is reported',
      'plain-yaml',
      wf({ job: "    <<: { if: github.ref == 'refs/heads/master' }\n" })
    ),

    // ---- a key is a plain name ----
    t3(
      'plain-yaml',
      'a tagged key in a one-line with, in a job that reads the production secret, is reported',
      'plain-yaml',
      guardedProd(CHECKOUT + SETUP_NODE_WITH('{ !!str cache: pnpm }'))
    ),
    t3(
      'plain-yaml',
      'an explicit key in a one-line with, in a job that reads the production secret, is reported',
      'plain-yaml',
      guardedProd(CHECKOUT + SETUP_NODE_WITH('{ ? cache : pnpm }'))
    ),
    t3(
      'plain-yaml',
      'a key with an anchor before its name in a block with, in a job that reads the production secret, is reported',
      'plain-yaml',
      guardedProd(CHECKOUT + SETUP_NODE('          &k cache: pnpm\n'))
    ),
    t3(
      'plain-yaml',
      'a key with an anchor before its name in a one-line with, in a job that reads the production secret, is reported',
      'plain-yaml',
      guardedProd(CHECKOUT + SETUP_NODE_WITH('{ &k cache: pnpm }'))
    ),
    t3(
      'plain-yaml',
      'a key with an anchor before the name jobs, in a workflow whose job reads the production secret with no if, is reported',
      'plain-yaml',
      wf({ on: DISPATCH, steps: CHECKOUT + PROD_ENV }).replace('jobs:\n', '&k jobs:\n')
    ),
    t3(
      'plain-yaml',
      'a key with white space inside its name in a one-line with, in a job that reads the production secret, is reported',
      'plain-yaml',
      guardedProd(CHECKOUT + SETUP_NODE_WITH('{ node-version: 24, my cache: pnpm }'))
    ),
    t3(
      'plain-yaml',
      'a tagged key in a one-line env, in a job that reads no secret, is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { !!str A: b }\n' })
    ),
    t3(
      'plain-yaml',
      'a key with white space inside its name in a one-line env, in a job that reads no secret, is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { A B: c }\n' })
    ),
    t3(
      'plain-yaml',
      'keys of letters, digits, _, - and ., plain or quoted, in a block and in a one-line with, are reported',
      'plain-yaml',
      wf({
        job: '    env:\n      FOO_BAR: x\n      a.b: y\n      v2: z\n      "QUOTED-KEY": w\n',
        steps:
          CHECKOUT +
          SETUP_NODE_WITH(
            '{ node-version: 24, FOO_BAR: x, a.b: y, v2: z, "quoted-key": w, \'k_2\': v }'
          ),
      })
    ),
    t3(
      'plain-yaml',
      'a quoted key at the top level is reported',
      'plain-yaml',
      wf().replace(DEFAULT_ON, '"on":\n  push:\n    branches: [dev]\n')
    ),
    t3(
      'plain-yaml',
      'a key with white space inside its name in a block with, in a job that reads the production secret, is reported',
      'plain-yaml',
      guardedProd(CHECKOUT + SETUP_NODE('          my cache: pnpm\n'))
    ),
    t3(
      'plain-yaml',
      'a quoted key with white space inside its name in a block with, in a job that reads the production secret, is reported',
      'plain-yaml',
      guardedProd(CHECKOUT + SETUP_NODE('          "my cache": pnpm\n'))
    ),
    t3(
      'plain-yaml',
      'a list item whose key has white space inside its name is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - my key: v\n' })
    ),
    t3(
      'plain-yaml',
      'an explicit key with no value inside a one-line flow mapping is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { ? a }\n' })
    ),
    t3(
      CACHE_RULE,
      'a quoted cache key with no space after the colon in a one-line with, in a job that reads the production secret, is reported',
      CACHE_RULE,
      guardedProd(CHECKOUT + SETUP_NODE_WITH('{ "cache":pnpm }')),
      undefined,
      ['plain-yaml']
    ),
    t3(
      'plain-yaml',
      'a --- with a value on its line, as the first line of structure, is reported',
      'plain-yaml',
      '--- fixture\n' + wf()
    ),

    // ---- the explicit forms of a key and of a value ----
    t3(
      'plain-yaml',
      'jobs written as an explicit key with a flow mapping of jobs on the next line, one job reading the production secret with no if, is reported',
      'plain-yaml',
      'name: fixture\non:\n  workflow_dispatch:\npermissions:\n  contents: read\n? jobs\n' +
        `: { build: ${FLOW_JOB_READING_PROD} }\n`
    ),
    t3(
      'plain-yaml',
      'jobs written as an explicit key with a block value, one job reading the production secret with no if, is reported',
      'plain-yaml',
      'name: fixture\non:\n  workflow_dispatch:\npermissions:\n  contents: read\n? jobs\n' +
        ': build:\n' +
        '    runs-on: ubuntu-latest\n    timeout-minutes: 10\n    steps:\n' +
        '      - run: echo ok\n        env:\n          P: ${{ secrets.PROD_READONLY_DATABASE_URL }}\n'
    ),
    t3(
      'plain-yaml',
      'a step whose uses is an explicit key and an explicit value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + `      - ? uses\n        : someone/thing@${SHA}\n` })
    ),
    t3(
      'plain-yaml',
      'an explicit cache key and its value under with, in a job that reads the production secret, are reported',
      'plain-yaml',
      guardedProd(CHECKOUT + SETUP_NODE('          ? cache\n          : pnpm\n'))
    ),
    t3('plain-yaml', 'a line that is only ? is reported', 'plain-yaml', wf({ top: '?\n' })),
    t3('plain-yaml', 'a line that is only a colon is reported', 'plain-yaml', wf({ top: ':\n' })),
    t3(
      'plain-yaml',
      'lines that start with ? and : in the body of a block scalar pass',
      null,
      wf({
        steps:
          CHECKOUT +
          '      - run: |\n          ? one\n          : two\n          ?\n          :\n' +
          '        env:\n          NOTE: >-\n            ? a note\n            : another\n',
      })
    ),
    t3(
      'plain-yaml',
      'a plain value that holds a ? or a : inside passes',
      null,
      wf({ steps: CHECKOUT + '      - name: is it ready?\n        run: echo a:b\n' })
    ),

    // ---- a tag inside a one-line flow value ----
    {
      // The key is a cache input, so the cache rule reports it too.
      name: 'plain-yaml: a tag before the value of the cache key in a one-line with, in a job that reads the production secret, is reported',
      rule: 'plain-yaml',
      also: [CACHE_RULE],
      src: guardedProd(CHECKOUT + SETUP_NODE_WITH('{ cache: !!str pnpm }')),
    },
    t3(
      'plain-yaml',
      'a tag before a value in a one-line with, in a job that reads no secret, is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + SETUP_NODE_WITH('{ node-version: !!str 24 }') })
    ),
    t3(
      'plain-yaml',
      'a tag before an item of a one-line list under branches is reported',
      'plain-yaml',
      wf({ on: '  push:\n    branches: [ !!str dev ]\n' })
    ),
    t3(
      'plain-yaml',
      'a tag before a value in a nested one-line flow mapping is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { a: { b: !x y } }\n' })
    ),
    // The next fixture is not valid YAML (a flow value may not hold an unquoted ${{ }}); the
    // line reader does not parse, and the ! stands inside the expression, so it is not a tag.
    t3(
      'plain-yaml',
      'a ! inside an expression in a one-line flow value passes',
      null,
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { if: ${{ !cancelled() }} }\n' })
    ),
    t3(
      'plain-yaml',
      'a ! inside a quoted expression in a one-line flow value passes',
      null,
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { if: "${{ !cancelled() }}" }\n' })
    ),
    t3(
      'plain-yaml',
      'a quoted value that starts with ! in a one-line flow value passes',
      null,
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { name: "!important" }\n' })
    ),
    t3(
      'plain-yaml',
      'a quoted item that starts with ! in a one-line list passes',
      null,
      wf({ on: "  push:\n    branches: [ '!a' ]\n" })
    ),

    // ---- a document marker ----
    t3(
      'plain-yaml',
      'a composite action written as --- and a flow mapping on one line, with a step that uses an action, is reported',
      'plain-yaml',
      '--- { name: probe, description: probe, runs: { using: composite, steps: [ { uses: someone/thing@main } ] } }\n',
      'action'
    ),
    t3(
      'plain-yaml',
      'a --- after the first line of structure is reported',
      'plain-yaml',
      wf().replace('name: fixture\n', 'name: fixture\n---\n')
    ),
    t3(
      'plain-yaml',
      'a line that is only ... at the end of the file is reported',
      'plain-yaml',
      wf() + '...\n'
    ),
    t3('plain-yaml', 'a --- as the first line of structure passes', null, '---\n' + wf()),
    t3(
      'plain-yaml',
      'a --- with a comment after it, as the first line of structure, passes',
      null,
      '--- # the workflow\n' + wf()
    ),
    t3(
      'plain-yaml',
      'a --- after comment lines and a blank line, as the first line of structure, passes',
      null,
      '# the workflow\n\n---\n' + wf()
    ),
    t3(
      'plain-yaml',
      'a --- as the first line of structure of a composite action passes',
      null,
      '---\n' + ACTION('npm i -g foo@1.2.3'),
      'action'
    ),
    t3(
      'plain-yaml',
      'lines that are only --- or ... in the body of a block scalar pass',
      null,
      wf({
        steps:
          CHECKOUT +
          "      - run: |\n          cat <<'EOF'\n          ---\n          ...\n          EOF\n" +
          '        env:\n          NOTE: >-\n            ---\n            ...\n',
      })
    ),

    // ---- an input name is compared without case ----
    {
      // An input name with a capital letter is refused as well as found.
      ...t3(
        CACHE_RULE,
        'CACHE: pnpm in a block with on actions/setup-node, in a job that reads the production secret, is reported',
        CACHE_RULE,
        guardedProd(CHECKOUT + SETUP_NODE('          CACHE: pnpm\n'))
      ),
      also: ['plain-yaml'],
    },
    {
      // An input name with a capital letter is refused as well as found.
      ...t3(
        CACHE_RULE,
        'Cache: pnpm in a block with on actions/setup-node, in a job that reads the production secret, is reported',
        CACHE_RULE,
        guardedProd(CHECKOUT + SETUP_NODE('          Cache: pnpm\n'))
      ),
      also: ['plain-yaml'],
    },
    {
      // An input name with a capital letter is refused as well as found.
      ...t3(
        CACHE_RULE,
        'CACHE: pnpm in a one-line with on actions/setup-node, in a job that reads the production secret, is reported',
        CACHE_RULE,
        guardedProd(CHECKOUT + SETUP_NODE_WITH('{ CACHE: pnpm }'))
      ),
      also: ['plain-yaml'],
    },
    {
      // An input name with a capital letter is refused as well as found.
      ...t3(
        CACHE_RULE,
        'Cache: pnpm after another input in a one-line with on actions/setup-node, in a job that reads the production secret, is reported',
        CACHE_RULE,
        guardedProd(CHECKOUT + SETUP_NODE_WITH('{ node-version: 24, Cache: pnpm }'))
      ),
      also: ['plain-yaml'],
    },
    {
      // An input name with a capital letter is refused as well as found.
      ...t3(
        CACHE_RULE,
        'CACHE: true on pnpm/action-setup, in a job that reads the production secret, is reported',
        CACHE_RULE,
        guardedProd(CHECKOUT + PNPM_SETUP('          CACHE: true\n'))
      ),
      also: ['plain-yaml'],
    },
    t3(
      CACHE_RULE,
      'CACHE-DEPENDENCY-PATH in upper case, in a block with, in a job that reads the production secret, is reported',
      'plain-yaml',
      guardedProd(CHECKOUT + SETUP_NODE('          CACHE-DEPENDENCY-PATH: pnpm-lock.yaml\n'))
    ),
    t3(
      CACHE_RULE,
      'CACHE-DEPENDENCY-PATH in upper case, in a one-line with, in a job that reads the production secret, is reported',
      'plain-yaml',
      guardedProd(
        CHECKOUT + SETUP_NODE_WITH('{ node-version: 24, CACHE-DEPENDENCY-PATH: pnpm-lock.yaml }')
      )
    ),
    t3(
      CACHE_RULE,
      'CACHE: pnpm in a block with, in a job that reads no production secret, is reported',
      'plain-yaml',
      wf({ on: DISPATCH, steps: CHECKOUT + SETUP_NODE('          CACHE: pnpm\n') + SECRET_ENV })
    ),
    t3(
      CACHE_RULE,
      'CACHE: pnpm in a one-line with, in a job that reads no production secret, is reported',
      'plain-yaml',
      wf({
        on: DISPATCH,
        steps: CHECKOUT + SETUP_NODE_WITH('{ node-version: 24, CACHE: pnpm }') + SECRET_ENV,
      })
    ),

    // ---- a line that is only a dash, a tag before a key, a block scalar header ----
    t3(
      'plain-yaml',
      'a first step that is only a dash, with its keys in a block on the next lines, is reported',
      'plain-yaml',
      wf({ steps: `      -\n        uses: actions/checkout@${SHA} # v4.2.2\n` + TAIL })
    ),
    t3(
      'plain-yaml',
      'a first step that is a dash and a comment, with its keys in a block on the next lines, is reported',
      'plain-yaml',
      wf({
        steps: `      - # the checkout\n        uses: actions/checkout@${SHA} # v4.2.2\n` + TAIL,
      })
    ),
    t3(
      'plain-yaml',
      'block scalars with an indentation indicator, with kept line breaks, and as list items pass, whatever their lines start with',
      null,
      wf({
        job:
          '    strategy:\n      matrix:\n        script:\n' +
          '          - |\n            { echo a; }\n' +
          '          - |\n            [ -f x ] && echo b\n' +
          '          - |\n            ! grep -q x README.md\n',
        steps:
          CHECKOUT +
          '      - run: |2\n          { echo a; }\n          [ -f x ] && echo b\n' +
          '      - run: |+\n          { echo a; }\n          [ -f x ] && echo b\n          ! grep -q x README.md\n\n' +
          TAIL,
      })
    ),
    t3(
      'plain-yaml',
      'a tag before the key jobs, in a workflow whose job reads the production secret with no if, is reported',
      'plain-yaml',
      wf({ on: DISPATCH, steps: CHECKOUT + PROD_ENV }).replace('jobs:\n', '!!str jobs:\n')
    ),
    t3(
      'plain-yaml',
      'a tag between the dash of a step and its key is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - !!str uses: someone/thing@main\n' })
    ),
    t3(
      'plain-yaml',
      'the non-specific tag before a flow mapping as a step is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - ! { uses: someone/thing@main }\n' })
    ),
    t3(
      'plain-yaml',
      'a verbatim tag before a flow mapping as a step is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - !<tag:yaml.org,2002:map> { uses: someone/thing@main }\n' })
    ),

    // ---- indentation is spaces ----
    {
      // The tab ends the step for the reader, so the cache rule does not see this line; the
      // case allows the cache rule beside plain-yaml and does not need it.
      name: 'plain-yaml: a tab as the indentation of the cache input under with, in a job that reads the production secret, is reported',
      rule: 'plain-yaml',
      also: [CACHE_RULE],
      src: guardedProd(CHECKOUT + SETUP_NODE('\tcache: pnpm\n')),
    },
    t3(
      'plain-yaml',
      'a tab as the indentation of a step key is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - name: a\n\trun: echo ok\n' })
    ),
    t3(
      'plain-yaml',
      'spaces and then a tab as the indentation of a key under env are reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env:\n        \tA: b\n' })
    ),
    t3(
      'plain-yaml',
      'a tab and then spaces as the indentation of a key under env are reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env:\n\t        A: b\n' })
    ),
    t3(
      'plain-yaml',
      'a job id indented with one tab under jobs is reported',
      'plain-yaml',
      flowWf(
        'jobs:\n\tbuild:\n    runs-on: ubuntu-latest\n    timeout-minutes: 10\n' +
          '    steps:\n      - run: echo ok\n'
      )
    ),
    t3(
      'plain-yaml',
      'a job whose lines are all indented with tabs, under jobs, is reported',
      'plain-yaml',
      flowWf(
        'jobs:\n\tbuild:\n\t\truns-on: ubuntu-latest\n\t\ttimeout-minutes: 10\n' +
          '\t\tsteps:\n\t\t\t- run: echo ok\n'
      )
    ),
    t3(
      'plain-yaml',
      'a tab in the indentation of a key of a step of a composite action is reported',
      'plain-yaml',
      'name: fixture\ndescription: fixture\nruns:\n  using: composite\n  steps:\n' +
        '    - name: install\n     \tshell: bash\n      run: echo ok\n',
      'action'
    ),
    t3(
      'plain-yaml',
      'a step of a composite action that is indented with a tab is reported',
      'plain-yaml',
      'name: fixture\ndescription: fixture\nruns:\n  using: composite\n  steps:\n' +
        '\t- name: install\n\t  shell: bash\n\t  run: echo ok\n',
      'action'
    ),
    t3(
      'plain-yaml',
      'a tab at the start of a line of a run block, after the indentation of the block, passes',
      null,
      wf({
        steps:
          CHECKOUT +
          "      - run: |\n          cat > Makefile <<'EOF'\n          all:\n          \techo ok\n          EOF\n" +
          '          make\n',
      })
    ),
    t3(
      'plain-yaml',
      'a tab at the start of a line of a run block of a composite action, after the indentation of the block, passes',
      null,
      'name: fixture\ndescription: fixture\nruns:\n  using: composite\n  steps:\n' +
        "    - name: build\n      shell: bash\n      run: |\n        cat > Makefile <<'EOF'\n" +
        '        all:\n        \techo ok\n        EOF\n',
      'action'
    ),
    t3(
      'plain-yaml',
      'a tab between a value and its comment passes',
      null,
      wf({
        on: '  push:\t# the trigger\n    branches: [dev]\n',
        steps: CHECKOUT + '      - name: a\t# note\n        run: echo ok\t# note\n',
      })
    ),
    t3(
      'plain-yaml',
      'a tab inside a quoted value passes',
      null,
      wf({
        steps:
          CHECKOUT +
          '      - name: "a\tb"\n        run: echo ok\n' +
          "      - name: 'c\td'\n        run: echo ok\n",
      })
    ),
    t3(
      'plain-yaml',
      'a tab inside a plain value passes',
      null,
      wf({ steps: CHECKOUT + '      - name: a\tb\n        run: echo ok\n' })
    ),
    t3(
      'plain-yaml',
      'a tab between a key and its value passes',
      null,
      wf({ steps: CHECKOUT + '      - name:\tticket\n        run:\techo ok\n' })
    ),

    // ---- an expression ends at its }} ----
    t3(
      'plain-yaml',
      "an if on a job that holds a } inside a string in its expression, ${{ format('}') == '}' }}, passes",
      null,
      wf({ job: "    if: ${{ format('}') == '}' }}\n" })
    ),
    t3(
      'plain-yaml',
      "an if on a step that holds a } inside a string in its expression, ${{ format('}') == '}' }}, passes",
      null,
      wf({ steps: CHECKOUT + "      - if: ${{ format('}') == '}' }}\n        run: echo ok\n" })
    ),
    t3(
      'default-branch-secrets',
      'a job if with the master term and a } inside a string, in a dispatch workflow that reads the production secret, passes',
      null,
      wf({
        on: DISPATCH,
        job: "    if: ${{ github.ref == 'refs/heads/master' && format('}') == '}' }}\n",
        steps: CHECKOUT + PROD_ENV,
      })
    ),
    t3(
      'plain-yaml',
      'a quoted expression with a { and a } of its own in a one-line with passes',
      null,
      wf({
        steps:
          CHECKOUT +
          '      - uses: ./.github/actions/local\n        with: { ref: "${{ format(\'{0}\', github.sha) }}" }\n',
      })
    ),
    // Four fixtures from here write an expression with no quotes inside { }, which is not valid
    // YAML; the line reader does not parse, and the text inside ${{ }} is not read as structure.
    t3(
      'plain-yaml',
      'an expression with a { and a } of its own, with no quotes on it, in a one-line with passes',
      null,
      wf({
        steps:
          CHECKOUT +
          "      - uses: ./.github/actions/local\n        with: { ref: ${{ format('{0}', github.sha) }} }\n",
      })
    ),
    t3(
      'plain-yaml',
      'an expression with a } inside a string, then another key, in a one-line with passes',
      null,
      wf({
        steps:
          CHECKOUT +
          "      - uses: ./.github/actions/local\n        with: { ref: ${{ format('}') }}, other: x }\n",
      })
    ),
    t3(
      CACHE_RULE,
      'a cache key after an expression with a } inside a string, in a one-line with, in a job that reads the production secret, is reported',
      CACHE_RULE,
      guardedProd(CHECKOUT + SETUP_NODE_WITH("{ ref: ${{ format('}') }}, cache: pnpm }"))
    ),
    t3(
      CACHE_RULE,
      'a cache key after an expression with a { inside a string, in a one-line with, in a job that reads the production secret, is reported, and the line is not refused as plain-yaml',
      CACHE_RULE,
      guardedProd(CHECKOUT + SETUP_NODE_WITH("{ ref: ${{ format('{') }}, cache: pnpm }"))
    ),
    t3(
      CACHE_RULE,
      'a cache key after a quoted expression with a } inside a string, in a one-line with, in a job that reads the production secret, is reported',
      CACHE_RULE,
      guardedProd(CHECKOUT + SETUP_NODE_WITH('{ ref: "${{ format(\'}\') }}", cache: pnpm }'))
    ),
    {
      // An unclosed expression on an if is also an unsound if.
      name: 'plain-yaml: an if on a step whose ${{ has no }} on its line, outside a block scalar, is reported',
      rule: 'plain-yaml',
      also: ['unsound-if'],
      src: wf({ steps: CHECKOUT + "      - if: ${{ github.ref == 'x'\n        run: echo ok\n" }),
    },
    {
      name: 'plain-yaml: an if on a step whose ${{ holds a } inside a string and has no }} on its line, outside a block scalar, is reported',
      rule: 'plain-yaml',
      also: ['unsound-if'],
      src: wf({ steps: CHECKOUT + "      - if: ${{ format('}') == '}'\n        run: echo ok\n" }),
    },
    t3(
      'plain-yaml',
      'a name whose ${{ has no }} on its line is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - name: ${{ github.sha\n        run: echo ok\n' })
    ),
    t3(
      'plain-yaml',
      'a folded if on a step whose ${{ opens on one line and whose }} closes some lines below passes',
      null,
      wf({
        steps:
          CHECKOUT +
          "      - if: >-\n          ${{\n            github.ref == 'refs/heads/dev'\n          }}\n        run: echo ok\n",
      })
    ),
    t3(
      'plain-yaml',
      'a folded if on a job, with a } inside a string in its body, whose ${{ opens on one line and whose }} closes some lines below passes',
      null,
      wf({
        job: "    if: >-\n      ${{\n        github.ref == 'refs/heads/dev' &&\n        format('}') == '}'\n      }}\n",
      })
    ),
    t3(
      'plain-yaml',
      "an if on a job that holds a }} inside a string in its expression, ${{ format('}}') == '}}' }}, passes",
      null,
      wf({ job: "    if: ${{ format('}}') == '}}' }}\n" })
    ),
    t3(
      CACHE_RULE,
      'a cache key after an expression with a }} inside a string, in a one-line with, in a job that reads the production secret, is reported',
      CACHE_RULE,
      guardedProd(CHECKOUT + SETUP_NODE_WITH("{ ref: ${{ format('}}') }}, cache: pnpm }"))
    ),
    t3(
      'no-event-in-run',
      'an expression in a run block that holds a }} inside a string and then github.event is reported',
      'no-event-in-run',
      wf({
        steps:
          CHECKOUT + "      - run: |\n          echo ${{ format('}}') == github.event.ref }}\n",
      })
    ),
    t3(
      'default-branch-secrets',
      'an expression in a run block that holds a } inside a string and then the production secret, in a dispatch workflow with no job if, is reported',
      'default-branch-secrets',
      wf({
        on: DISPATCH,
        steps:
          CHECKOUT +
          "      - run: |\n          echo ${{ format('}') && secrets.PROD_READONLY_DATABASE_URL }}\n",
      })
    ),

    // ---- in a block scalar body an expression stays on one line ----
    // A multi-line expression in the body of a run block or a folded env value is refused, so a
    // value on a later line of it is never left unread.
    t3(
      'plain-yaml',
      'the production secret on a line of its own in the middle of an expression in a run block is reported',
      'plain-yaml',
      wf({ on: DISPATCH, steps: CHECKOUT + RUN_EXPR('secrets.PROD_READONLY_DATABASE_URL') })
    ),
    t3(
      'plain-yaml',
      'the production secret on a line of its own in the middle of an expression in a folded env value is reported',
      'plain-yaml',
      wf({ on: DISPATCH, steps: CHECKOUT + ENV_EXPR('secrets.PROD_READONLY_DATABASE_URL') })
    ),
    t3(
      'plain-yaml',
      'toJSON(secrets) on a line of its own in the middle of an expression in a run block is reported',
      'plain-yaml',
      wf({ on: DISPATCH, steps: CHECKOUT + RUN_EXPR('toJSON(secrets)') })
    ),
    t3(
      'plain-yaml',
      'toJSON(secrets) on a line of its own in the middle of an expression in a folded env value is reported',
      'plain-yaml',
      wf({ on: DISPATCH, steps: CHECKOUT + ENV_EXPR('toJSON(secrets)') })
    ),
    t3(
      'plain-yaml',
      'a named secret on a line of its own in the middle of an expression in a run block, in a pull_request workflow, is reported',
      'plain-yaml',
      wf({ on: PR, steps: CHECKOUT + RUN_EXPR('secrets.SOME_TOKEN') })
    ),
    t3(
      'plain-yaml',
      'a named secret on a line of its own in the middle of an expression in a folded env value, in a pull_request workflow, is reported',
      'plain-yaml',
      wf({ on: PR, steps: CHECKOUT + ENV_EXPR('secrets.SOME_TOKEN') })
    ),
    t3(
      'plain-yaml',
      'a pull request title on a line of its own in the middle of an expression in a run block is reported',
      'plain-yaml',
      wf({ on: PR, steps: CHECKOUT + RUN_EXPR('github.event.pull_request.title') })
    ),
    t3(
      'plain-yaml',
      'a pull request title on a line of its own in the middle of an expression in a folded env value is reported',
      'plain-yaml',
      wf({ on: PR, steps: CHECKOUT + ENV_EXPR('github.event.pull_request.title') })
    ),
    {
      // The opening line holds the secret, and the reader reads that line, so the guard rule
      // reports the job as well.
      name: 'plain-yaml: the production secret on the line that opens an expression in a run block is reported',
      rule: 'plain-yaml',
      also: ['default-branch-secrets'],
      src: wf({
        on: DISPATCH,
        steps:
          CHECKOUT +
          '      - run: |\n          echo "${{ secrets.PROD_READONLY_DATABASE_URL ||\n            github.sha }}"\n',
      }),
    },
    t3(
      'plain-yaml',
      'the production secret on the line that closes an expression in a run block is reported',
      'plain-yaml',
      wf({
        on: DISPATCH,
        steps:
          CHECKOUT +
          '      - run: |\n          echo "${{\n            secrets.PROD_READONLY_DATABASE_URL }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'an index of the production secret in the middle of an expression that holds a } inside a string on its first line is reported',
      'plain-yaml',
      wf({
        on: DISPATCH,
        steps:
          CHECKOUT + RUN_EXPR("secrets['PROD_READONLY_DATABASE_URL']", "${{ format('}',", ') }}"'),
      })
    ),
    t3(
      'plain-yaml',
      'an expression of three lines in a run block, with no secret and no event value, is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + RUN_EXPR('github.sha') })
    ),
    t3(
      'plain-yaml',
      'a run block with a ${{ that no }} closes in the block is reported',
      'plain-yaml',
      wf({
        steps: CHECKOUT + '      - run: |\n          echo "${{ github.sha\n          echo ok\n',
      })
    ),
    t3(
      'plain-yaml',
      'a run block with a ${{ that no }} closes in the block, and a }} on a later line outside the block, is reported',
      'plain-yaml',
      wf({
        steps:
          CHECKOUT +
          '      - run: |\n          echo "${{ github.sha\n        env:\n          A: b }}\n',
      })
    ),
    t3(
      'plain-yaml',
      'a folded env value with a ${{ that no }} closes in the value is reported',
      'plain-yaml',
      wf({
        steps:
          CHECKOUT +
          '      - run: echo ok\n        env:\n          A: >-\n            ${{\n              github.sha\n',
      })
    ),
    t3(
      'pr-no-secrets',
      'secrets.NAME as plain shell text on a line that opens no expression, in a pull_request workflow, passes',
      null,
      wf({
        on: PR,
        steps:
          CHECKOUT +
          '      - run: |\n          echo "set secrets.SOME_TOKEN in the settings of the repository"\n',
      })
    ),
    t3(
      'default-branch-secrets',
      'secrets.PROD_READONLY_DATABASE_URL as plain shell text on a line that opens no expression, in a dispatch workflow with no job if, passes',
      null,
      wf({
        on: DISPATCH,
        steps:
          CHECKOUT +
          '      - run: |\n          echo "the name is secrets.PROD_READONLY_DATABASE_URL"\n',
      })
    ),

    // ---- a file is printable ASCII ----
    ...(
      [
        ['a lone carriage return', '\r'],
        ['U+0085', '\u0085'],
        ['U+2028', '\u2028'],
        ['U+2029', '\u2029'],
        ['U+00A0', '\u00a0'],
      ] as [string, string][]
    ).flatMap(([what, ch]) => [
      t3(
        'plain-yaml',
        `${what} between two steps, the second step holding an action that is not pinned, is reported`,
        'plain-yaml',
        wf({ steps: CHECKOUT + `      - run: echo ok${ch}      - uses: someone/thing@main\n` })
      ),
      t3(
        'plain-yaml',
        `${what} inside a comment is reported`,
        'plain-yaml',
        wf({ steps: CHECKOUT + `      # a note${ch}      - uses: someone/thing@main\n` + TAIL })
      ),
      t3(
        'plain-yaml',
        `${what} inside the body of a run block is reported`,
        'plain-yaml',
        wf({
          steps:
            CHECKOUT + `      - run: |\n          echo a${ch}      - uses: someone/thing@main\n`,
        })
      ),
    ]),
    t3(
      'plain-yaml',
      'a file with carriage return and line feed line ends, a comment and a block scalar passes',
      null,
      wf({
        steps:
          CHECKOUT + '      # a note\n      - run: |\n          echo a\n          echo b\n' + TAIL,
      })
        .split('\n')
        .join('\r\n')
    ),
    t3(
      'plain-yaml',
      'a tab inside a run block, after the first character that is not white space, passes',
      null,
      wf({ steps: CHECKOUT + '      - run: |\n          echo a\tb\n' })
    ),

    // ---- one key grammar ----
    t3(
      'plain-yaml',
      'a key that starts with a digit is reported',
      'plain-yaml',
      wf({ job: '    env:\n      9x: 1\n' })
    ),
    t3(
      'plain-yaml',
      'a key that starts with - is reported',
      'plain-yaml',
      wf({ job: '    env:\n      -x: 1\n' })
    ),
    t3(
      'plain-yaml',
      'a key that starts with . is reported',
      'plain-yaml',
      wf({ job: '    env:\n      .x: 1\n' })
    ),
    t3(
      'plain-yaml',
      'a key that holds a . is reported',
      'plain-yaml',
      wf({ job: '    env:\n      a.b: 1\n' })
    ),
    t3(
      'plain-yaml',
      'a key in double quotes is reported',
      'plain-yaml',
      wf({ job: '    env:\n      "x": 1\n' })
    ),
    t3(
      'plain-yaml',
      'a key in single quotes is reported',
      'plain-yaml',
      wf({ job: "    env:\n      'x': 1\n" })
    ),
    t3(
      'plain-yaml',
      'a key that starts with a digit, with a block scalar after it that holds persist-credentials: false, in the env of a job, is reported',
      'plain-yaml',
      wf({ job: '    env:\n      9x: |\n        persist-credentials: false\n' })
    ),
    {
      // The line under env does not set the input of the step, so the checkout is reported too.
      ...t3(
        'plain-yaml',
        'a key that starts with a digit, with a block scalar after it that holds persist-credentials: false, in the env of a checkout step, is reported',
        'plain-yaml',
        wf({
          steps:
            `      - uses: actions/checkout@${SHA} # v4.2.2\n        env:\n          9x: |\n` +
            '            persist-credentials: false\n' +
            TAIL,
        })
      ),
      also: ['no-persisted-token'],
    },
    t3(
      'plain-yaml',
      'a key that starts with a digit, with an open flow after it and a job if on the next line, in the env of a job, is reported',
      'plain-yaml',
      wf({
        on: DISPATCH,
        job: "    env:\n      9x: { a: b,\n    if: github.ref == 'refs/heads/master'\n    }\n",
        steps: CHECKOUT + PROD_ENV,
      })
    ),
    t3(
      'plain-yaml',
      'a key that starts with a digit, with an open flow after it and a job if on the next line, in the env of a checkout step, is reported',
      'plain-yaml',
      wf({
        on: DISPATCH,
        steps:
          PROD_ENV +
          checkoutWith('') +
          "        env:\n          9x: { a: b,\n    if: github.ref == 'refs/heads/master'\n    }\n",
      })
    ),
    t3(
      'plain-yaml',
      'the keys fetch-depth, node_version, _x and x9, in a block env and in a one-line env, pass',
      null,
      wf({
        job: '    env:\n      fetch-depth: 0\n      node_version: 24\n      _x: 1\n      x9: 2\n',
        steps:
          CHECKOUT +
          '      - run: echo ok\n        env: { fetch-depth: 0, node_version: 24, _x: 1, x9: 2 }\n',
      })
    ),

    // ---- an if that is not the if of a job or of a step ----
    ...(
      [
        ['the production secret', 'secrets.PROD_READONLY_DATABASE_URL', DISPATCH],
        ['a named secret', 'secrets.SOME_TOKEN', PR],
        ['toJSON(secrets)', 'toJSON(secrets)', DISPATCH],
      ] as [string, string, string][]
    ).flatMap(([what, middle, on]) => [
      t3(
        'plain-yaml',
        `a folded if as the name of an environment variable of a job, with ${what} on a middle line of its expression, is reported`,
        'plain-yaml',
        wf({
          on,
          job: `    env:\n      if: >-\n        \${{\n          ${middle}\n        }}\n`,
        })
      ),
      t3(
        'plain-yaml',
        `a folded if as the name of an environment variable of a step, with ${what} on a middle line of its expression, is reported`,
        'plain-yaml',
        wf({
          on,
          steps:
            CHECKOUT +
            `      - run: echo ok\n        env:\n          if: >-\n            \${{\n              ${middle}\n            }}\n`,
        })
      ),
      t3(
        'plain-yaml',
        `a folded if as an input under with, with ${what} on a middle line of its expression, is reported`,
        'plain-yaml',
        wf({
          on,
          steps:
            CHECKOUT +
            `      - uses: ./.github/actions/local\n        with:\n          if: >-\n            \${{\n              ${middle}\n            }}\n`,
        })
      ),
    ]),

    // ---- secrets is followed by a name ----
    ...(
      [
        ['secrets.* in a run line', stepRun('echo "${{ secrets.* }}"')],
        ['secrets.* in an env value', secretEnv('${{ secrets.* }}')],
        ['secrets.* inside toJSON', secretEnv('${{ toJSON(secrets.*) }}')],
        ['secrets.* inside join', secretEnv("${{ join(secrets.*, ',') }}")],
        ['the bare word secrets as an argument of join', secretEnv("${{ join(secrets, ',') }}")],
        [
          'the bare word secrets as an argument of format',
          secretEnv("${{ format('{0}', secrets) }}"),
        ],
        [
          'secrets . NAME with white space on both sides of the dot',
          secretEnv('${{ secrets . SOME_TOKEN }}'),
        ],
        ['secrets .NAME with white space before the dot', secretEnv('${{ secrets .SOME_TOKEN }}')],
      ] as [string, string][]
    ).flatMap(([what, step]) => {
      // A * after the dot is refused as well as counted as every secret.
      const star: { also?: Rule[] } =
        what.includes('secrets.*') || what.includes('bare word') ? { also: ['plain-yaml'] } : {}
      return [
        {
          ...t3(
            'pr-no-secrets',
            `${what}, in a pull_request workflow, is reported`,
            'pr-no-secrets',
            wf({ on: PR, steps: CHECKOUT + step })
          ),
          ...star,
        },
        {
          ...t3(
            'default-branch-secrets',
            `${what}, in a dispatch job with no if, is reported`,
            'default-branch-secrets',
            wf({ on: DISPATCH, steps: CHECKOUT + step })
          ),
          ...star,
        },
      ]
    }),
    t3(
      'default-branch-secrets',
      'secrets.RAILWAY_STAGING_TOKEN in an env value, in a dispatch job with no if, passes',
      null,
      wf({ on: DISPATCH, steps: CHECKOUT + secretEnv('${{ secrets.RAILWAY_STAGING_TOKEN }}') })
    ),
    t3(
      'default-branch-secrets',
      'secrets.RAILWAY_STAGING_TOKEN in a run line, in a dispatch job with no if, passes',
      null,
      wf({ on: DISPATCH, steps: CHECKOUT + stepRun('echo "${{ secrets.RAILWAY_STAGING_TOKEN }}"') })
    ),

    // ---- a context is read by its dotted name ----
    t3(
      'plain-yaml',
      "the index form github.event['workflow_run']['head_sha'] on a checkout ref is reported",
      'plain-yaml',
      wf({
        on: RUN_ON,
        steps:
          checkoutWith("          ref: ${{ github.event['workflow_run']['head_sha'] }}\n") + TAIL,
      })
    ),
    t3(
      'plain-yaml',
      "the index form github.event.workflow_run['head_sha'] on a checkout ref is reported",
      'plain-yaml',
      wf({
        on: RUN_ON,
        steps: checkoutWith("          ref: ${{ github.event.workflow_run['head_sha'] }}\n") + TAIL,
      })
    ),
    t3(
      'plain-yaml',
      "the index form github['event']['pull_request']['title'] in a run line is reported",
      'plain-yaml',
      wf({
        on: PR,
        steps: CHECKOUT + stepRun("echo \"${{ github['event']['pull_request']['title'] }}\""),
      })
    ),
    t3(
      'plain-yaml',
      "the index form github['head_ref'] in a run line is reported",
      'plain-yaml',
      wf({ on: PR, steps: CHECKOUT + stepRun('echo "${{ github[\'head_ref\'] }}"') })
    ),
    t3(
      'plain-yaml',
      'a [ in the if of a job, written without the expression braces, is reported',
      'plain-yaml',
      wf({ job: "    if: github['ref'] == 'refs/heads/dev'\n" })
    ),
    t3(
      'plain-yaml',
      'a [ in the if of a step, written without the expression braces, is reported',
      'plain-yaml',
      wf({
        steps: CHECKOUT + "      - if: github['ref'] == 'refs/heads/dev'\n        run: echo ok\n",
      })
    ),
    t3(
      OWN,
      'github.event.WORKFLOW_RUN.HEAD_SHA in upper case on a checkout ref, in a workflow_run workflow with no job if, is reported',
      OWN,
      wf({
        on: RUN_ON,
        steps: checkoutWith('          ref: ${{ github.event.WORKFLOW_RUN.HEAD_SHA }}\n') + TAIL,
      })
    ),
    t3(
      OWN,
      'github . EVENT . workflow_run . head_sha with white space on both sides of the dots and upper case on a checkout ref, in a workflow_run workflow with no job if, is reported',
      OWN,
      wf({
        on: RUN_ON,
        steps:
          checkoutWith('          ref: ${{ github . EVENT . workflow_run . head_sha }}\n') + TAIL,
      })
    ),
    t3(
      'no-event-in-run',
      'GITHUB.HEAD_REF in upper case in a run line is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + stepRun('git switch "${{ GITHUB.HEAD_REF }}"') })
    ),
    t3(
      'no-event-in-run',
      'github . head_ref with white space on both sides of the dot in a run line is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + stepRun('git switch "${{ github . head_ref }}"') })
    ),
    t3(
      'plain-yaml',
      "a [ inside a quoted string in an expression of an if, contains('[a]', 'a'), passes",
      null,
      wf({
        steps: CHECKOUT + "      - if: ${{ contains('[a]', 'a') }}\n        run: echo ok\n",
      })
    ),
    t3(
      'plain-yaml',
      "a [ inside a quoted string in an expression of a run line, contains('[a]', 'a'), passes",
      null,
      wf({ steps: CHECKOUT + stepRun("echo \"${{ contains('[a]', 'a') }}\"") })
    ),

    // ---- an input that must be present is spelled as documented ----
    t3(
      'no-persisted-token',
      'a checkout with a one-line with that holds fetch-depth and persist-credentials: false is reported',
      'no-persisted-token',
      wf({
        steps:
          `      - uses: actions/checkout@${SHA} # v4.2.2\n        with: { fetch-depth: 0, persist-credentials: false }\n` +
          TAIL,
      })
    ),
    {
      // An input name with a capital letter is refused as well as found.
      ...t3(
        'no-persisted-token',
        'a checkout with Persist-Credentials: false in a block with is reported',
        'no-persisted-token',
        wf({
          steps:
            `      - uses: actions/checkout@${SHA} # v4.2.2\n        with:\n          Persist-Credentials: false\n` +
            TAIL,
        })
      ),
      also: ['plain-yaml'],
    },
    {
      // An input name with a capital letter is refused as well as found.
      ...t3(
        'no-persisted-token',
        'a checkout with PERSIST-CREDENTIALS: false in a block with is reported',
        'no-persisted-token',
        wf({
          steps:
            `      - uses: actions/checkout@${SHA} # v4.2.2\n        with:\n          PERSIST-CREDENTIALS: false\n` +
            TAIL,
        })
      ),
      also: ['plain-yaml'],
    },

    // ---- a double-quoted value holds no backslash ----
    t3(
      'plain-yaml',
      'an escape in the name of the production secret, in a double-quoted env value, in a dispatch job with no if, is reported',
      'plain-yaml',
      wf({
        on: DISPATCH,
        steps: CHECKOUT + secretEnv('"${{ secrets.PROD_READONLY_DATABASE_\\x55RL }}"'),
      })
    ),
    {
      // The line still names the secret, so the guard rule reports the job too.
      name: 'plain-yaml: an escape in the $ of an expression that reads the production secret, in a double-quoted env value, is reported',
      rule: 'plain-yaml',
      also: ['default-branch-secrets'],
      src: wf({
        on: DISPATCH,
        steps: CHECKOUT + secretEnv('"\\x24{{ secrets.PROD_READONLY_DATABASE_URL }}"'),
      }),
    },
    t3(
      'plain-yaml',
      'an escape in the $ of an expression in a double-quoted run value is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps: CHECKOUT + stepRun('"echo \\x24{{ github.event.pull_request.title }}"'),
      })
    ),
    t3(
      'plain-yaml',
      'an escape in a name of an expression in a double-quoted checkout ref, in a workflow_run workflow with no job if, is reported',
      'plain-yaml',
      wf({
        on: RUN_ON,
        steps:
          checkoutWith('          ref: "${{ github.event.workflow_run.\\x68ead_sha }}"\n') + TAIL,
      })
    ),
    t3(
      'plain-yaml',
      'an escape in a double-quoted uses value is reported',
      'plain-yaml',
      wf({
        steps:
          CHECKOUT +
          '      - uses: "./.github/actions/local\\x2f\\x2e\\x2e\\x2f\\x2e\\x2e\\x2fscripts/run"\n',
      })
    ),
    t3(
      'plain-yaml',
      'a double-quoted value with no backslash passes',
      null,
      wf({ steps: CHECKOUT + '      - name: "a b"\n        run: "echo ok"\n' })
    ),
    t3(
      'plain-yaml',
      'a single-quoted value with a backslash passes',
      null,
      wf({ steps: CHECKOUT + "      - name: 'a\\b'\n        run: 'echo a\\b'\n" })
    ),
    t3(
      'plain-yaml',
      'a backslash in the body of a run block passes',
      null,
      wf({ steps: CHECKOUT + '      - run: |\n          printf "%s\\n" a\\\\b\n' })
    ),

    // ---- a value starts on the line of its key and ends there ----
    t3(
      'plain-yaml',
      'a run value on the line after run:, plain, is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps: CHECKOUT + '      - run:\n          echo "${{ github.event.pull_request.title }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'a run value on the line after run:, quoted, is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps: CHECKOUT + '      - run:\n          "echo ${{ github.event.pull_request.title }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'a | alone on the line after run: is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps:
          CHECKOUT +
          '      - run:\n          |\n          echo "${{ github.event.pull_request.title }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'a continuation line of a run value is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps: CHECKOUT + '      - run: echo a\n          ${{ github.event.pull_request.title }}\n',
      })
    ),
    t3(
      'plain-yaml',
      'a continuation line of an env value is reported',
      'plain-yaml',
      wf({
        steps: CHECKOUT + '      - run: echo ok\n        env:\n          T: abc\n            def\n',
      })
    ),
    t3(
      'plain-yaml',
      'a continuation line of a list item is reported',
      'plain-yaml',
      wf({ on: '  push:\n    branches:\n      - dev\n        more\n' })
    ),
    t3(
      'plain-yaml',
      'a blank line between run: and the run value on a later line changes nothing, the file is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps:
          CHECKOUT + '      - run:\n\n          echo "${{ github.event.pull_request.title }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'a comment line between run: and the run value on a later line changes nothing, the file is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps:
          CHECKOUT +
          '      - run:\n          # a note\n          echo "${{ github.event.pull_request.title }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'a key with a mapping below it and a key with a list below it pass',
      null,
      wf({
        job: '    strategy:\n      matrix:\n        os:\n          - ubuntu-latest\n',
        steps: CHECKOUT + '      - run: echo ok\n        env:\n          A: b\n',
      })
    ),
    t3(
      'plain-yaml',
      'a blank line and a comment line between a key and the mapping below it pass',
      null,
      wf({
        steps:
          CHECKOUT + '      - run: echo ok\n        env:\n\n          # a note\n          A: b\n',
      })
    ),

    // ---- an expression in a run text is read wherever it stands ----
    t3(
      'no-event-in-run',
      'an event expression in a comment line of a run block is reported',
      'no-event-in-run',
      wf({
        on: PR,
        steps:
          CHECKOUT +
          '      - run: |\n          # ${{ github.event.pull_request.title }}\n          echo ok\n',
      })
    ),
    t3(
      'no-event-in-run',
      'an event expression in the comment tail of a plain one-line run value is not part of the run text and passes',
      null,
      wf({
        on: PR,
        steps: CHECKOUT + stepRun('echo ok # ${{ github.event.pull_request.title }}'),
      })
    ),
    t3(
      'no-event-in-run',
      'an event expression after a # on a line of a run block is reported',
      'no-event-in-run',
      wf({
        on: PR,
        steps:
          CHECKOUT + '      - run: |\n          echo ok # ${{ github.event.pull_request.title }}\n',
      })
    ),
    t3(
      'pr-no-secrets',
      'a secret in a comment line of a run block, in a pull_request workflow, is reported',
      'pr-no-secrets',
      wf({
        on: PR,
        steps:
          CHECKOUT + '      - run: |\n          # ${{ secrets.SOME_TOKEN }}\n          echo ok\n',
      })
    ),
    t3(
      'pr-no-secrets',
      'a secret after a # on a line of a run block, in a pull_request workflow, is reported',
      'pr-no-secrets',
      wf({
        on: PR,
        steps: CHECKOUT + '      - run: |\n          echo ok # ${{ secrets.SOME_TOKEN }}\n',
      })
    ),
    t3(
      'default-branch-secrets',
      'the production secret in a comment line of a run block, in a dispatch job with no if, is reported',
      'default-branch-secrets',
      wf({
        on: DISPATCH,
        steps:
          CHECKOUT +
          '      - run: |\n          # ${{ secrets.PROD_READONLY_DATABASE_URL }}\n          echo ok\n',
      })
    ),
    t3(
      'pinned-cli',
      'a global install in a comment line of a run block is not a command and passes',
      null,
      wf({ steps: CHECKOUT + '      - run: |\n          # npm i -g left-pad\n          echo ok\n' })
    ),
    t3(
      'no-secret-argument',
      'a secret as an argument in a comment line of a run block, in a push workflow, is not a command and passes',
      null,
      wf({
        steps:
          CHECKOUT +
          '      - run: |\n          # some-tool --token ${{ secrets.SOME_TOKEN }}\n          echo ok\n',
      })
    ),

    // ---- a context is followed by a name ----
    t3(
      'plain-yaml',
      'github.event.* on a checkout ref, in a workflow_run workflow with no job if, is reported',
      'plain-yaml',
      wf({ on: RUN_ON, steps: checkoutWith('          ref: ${{ github.event.* }}\n') + TAIL })
    ),
    t3(
      'plain-yaml',
      'github.* in a run line is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + stepRun('echo "${{ github.* }}"') })
    ),
    t3(
      'plain-yaml',
      'github . * with white space on both sides of the dot in a run line is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + stepRun('echo "${{ github . * }}"') })
    ),
    {
      name: 'plain-yaml: secrets.* in an env value, in a pull_request workflow, is reported',
      rule: 'plain-yaml',
      also: ['pr-no-secrets'],
      src: wf({ on: PR, steps: CHECKOUT + secretEnv('${{ secrets.* }}') }),
    },
    {
      name: 'plain-yaml: secrets.* in an env value, in a dispatch job with no if, is reported',
      rule: 'plain-yaml',
      also: ['default-branch-secrets'],
      src: wf({ on: DISPATCH, steps: CHECKOUT + secretEnv('${{ secrets.* }}') }),
    },
    t3(
      'plain-yaml',
      'a part of a fromJSON result on a checkout ref, in a workflow_run workflow with no job if, is reported',
      'plain-yaml',
      wf({
        on: RUN_ON,
        steps:
          checkoutWith(
            '          ref: ${{ fromJSON(toJSON(github.event.workflow_run)).head_sha }}\n'
          ) + TAIL,
      })
    ),
    {
      // The run line names github.event, so the event rule reports it too.
      name: 'plain-yaml: a part of a fromJSON result in a run line is reported',
      rule: 'plain-yaml',
      also: ['no-event-in-run'],
      src: wf({
        on: PR,
        steps:
          CHECKOUT + stepRun('echo "${{ fromJSON(toJSON(github.event)).pull_request.title }}"'),
      }),
    },
    t3(
      'plain-yaml',
      'a part of a fromJSON result with white space before the dot is reported',
      'plain-yaml',
      wf({
        steps: CHECKOUT + secretEnv('${{ fromJSON(toJSON(inputs)) .name }}'),
      })
    ),
    t3(
      'plain-yaml',
      'a [ directly after the ) of a call in an expression is reported',
      'plain-yaml',
      wf({
        steps: CHECKOUT + secretEnv("${{ fromJSON(toJSON(inputs))['name'] }}"),
      })
    ),
    t3(
      'plain-yaml',
      'a part of a fromJSON result in an if written without the expression braces is reported',
      'plain-yaml',
      wf({ job: "    if: fromJSON(toJSON(inputs)).name == 'dev'\n" })
    ),
    t3(
      'plain-yaml',
      'toJSON(github) in an env value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + secretEnv('${{ toJSON(github) }}') })
    ),
    t3(
      'plain-yaml',
      "hashFiles('**/pnpm-lock.yaml') in an input of a local action passes",
      null,
      wf({
        steps:
          CHECKOUT +
          "      - uses: ./.github/actions/local\n        with:\n          key: ${{ hashFiles('**/pnpm-lock.yaml') }}\n",
      })
    ),
    t3(
      'plain-yaml',
      'github.event_name and github.sha in an env value and in an if pass',
      null,
      wf({
        job: "    if: github.event_name == 'push' && github.sha != ''\n",
        steps: CHECKOUT + secretEnv('${{ github.event_name }} ${{ github.sha }}'),
      })
    ),
    t3(
      'plain-yaml',
      "'github-actions[bot]' as a quoted string in an if, with and without the expression braces, passes",
      null,
      wf({
        job: "    if: github.actor == 'github-actions[bot]'\n",
        steps:
          CHECKOUT +
          "      - if: ${{ github.actor == 'github-actions[bot]' }}\n        run: echo ok\n",
      })
    ),
    t3(
      'plain-yaml',
      'always() and needs.guard.outputs.have-prod-url in an if pass',
      null,
      wf({
        job: "    if: ${{ always() && needs.guard.outputs.have-prod-url == 'true' }}\n",
      })
    ),

    // ---- a checkout ref under workflow_run reads the github context only ----
    ...(
      [
        ['env', 'env.REF'],
        ['a step output', 'steps.meta.outputs.ref'],
        ['needs', 'needs.guard.outputs.ref'],
        ['inputs', 'inputs.ref'],
        ['vars', 'vars.REF'],
        ['matrix', 'matrix.ref'],
        ['github and env', 'github.sha || env.REF'],
      ] as [string, string][]
    ).map(([what, expr]) =>
      t3(
        OWN,
        `a checkout ref that reads ${what}, in a workflow_run workflow with no job if, is reported`,
        OWN,
        wf({
          on: RUN_ON,
          steps: checkoutWith(`          ref: \${{ ${expr} }}\n`) + TAIL,
        })
      )
    ),
    t3(
      OWN,
      'a checkout ref that reads env, in a workflow_run workflow whose job if holds the three terms, passes',
      null,
      wf({
        on: RUN_ON,
        job: OWN_JOB_IF,
        steps: checkoutWith('          ref: ${{ env.REF }}\n') + TAIL,
      })
    ),
    t3(
      OWN,
      'a checkout ref that reads env, in a workflow that push starts, passes',
      null,
      wf({ steps: checkoutWith('          ref: ${{ env.REF }}\n') + TAIL })
    ),

    // ---- persist-credentials: false stands directly under the with of the step ----
    t3(
      'no-persisted-token',
      'persist-credentials: false under the env of a checkout step with no with is reported',
      'no-persisted-token',
      wf({
        steps:
          `      - uses: actions/checkout@${SHA} # v4.2.2\n        env:\n          persist-credentials: false\n` +
          TAIL,
      })
    ),
    t3(
      'no-persisted-token',
      'persist-credentials: false under the env of a checkout step, beside a with that holds another input, is reported',
      'no-persisted-token',
      wf({
        steps:
          `      - uses: actions/checkout@${SHA} # v4.2.2\n        with:\n          fetch-depth: 0\n        env:\n          persist-credentials: false\n` +
          TAIL,
      })
    ),
    t3(
      'no-persisted-token',
      'persist-credentials: False with a capital in a block with is reported',
      'no-persisted-token',
      wf({
        steps:
          `      - uses: actions/checkout@${SHA} # v4.2.2\n        with:\n          persist-credentials: False\n` +
          TAIL,
      })
    ),
    t3(
      'no-persisted-token',
      'persist_credentials: false with an underscore in a block with is reported',
      'no-persisted-token',
      wf({
        steps:
          `      - uses: actions/checkout@${SHA} # v4.2.2\n        with:\n          persist_credentials: false\n` +
          TAIL,
      })
    ),
    t3(
      'no-persisted-token',
      "persist-credentials: 'false' in single quotes directly under the with of the step is reported",
      'no-persisted-token',
      wf({
        steps:
          `      - name: get the code\n        uses: actions/checkout@${SHA} # v4.2.2\n        with:\n` +
          "          fetch-depth: 0\n          persist-credentials: 'false'\n",
      })
    ),
    t3(
      'no-persisted-token',
      'persist-credentials: "false" in double quotes directly under the with of the step is reported',
      'no-persisted-token',
      wf({
        steps:
          `      - name: get the code\n        uses: actions/checkout@${SHA} # v4.2.2\n        with:\n` +
          '          fetch-depth: 0\n          persist-credentials: "false"\n',
      })
    ),
    t3(
      'no-persisted-token',
      'persist-credentials: false one level deeper than with, under another input, is reported',
      'no-persisted-token',
      wf({
        steps:
          `      - uses: actions/checkout@${SHA} # v4.2.2\n        with:\n          extra:\n            persist-credentials: false\n` +
          TAIL,
      })
    ),
    t3(
      'no-persisted-token',
      'persist-credentials: false under the with of the step, with an env mapping before it, passes',
      null,
      wf({
        steps:
          `      - uses: actions/checkout@${SHA} # v4.2.2\n        env:\n          A: b\n        with:\n          persist-credentials: false\n` +
          TAIL,
      })
    ),

    // ---- other forms the reader refuses or reports ----
    t3(
      'plain-yaml',
      'a lone carriage return between two steps of a composite action, the second step holding an action that is not pinned, is reported',
      'plain-yaml',
      'name: fixture\ndescription: fixture\nruns:\n  using: composite\n  steps:\n' +
        '    - run: echo ok\r    - uses: someone/thing@main\n',
      'action'
    ),
    t3(
      'default-branch-secrets',
      'SECRETS. in capital letters with the name of the production secret, in a dispatch job with no if, is reported',
      'default-branch-secrets',
      wf({
        on: DISPATCH,
        steps: CHECKOUT + secretEnv('${{ SECRETS.PROD_READONLY_DATABASE_URL }}'),
      })
    ),
    t3(
      'plain-yaml',
      "the index form github['event'] in the body of a run block is reported",
      'plain-yaml',
      wf({
        on: PR,
        steps:
          CHECKOUT +
          "      - run: |\n          echo \"${{ github['event']['pull_request']['title'] }}\"\n",
      })
    ),
    t3(
      'plain-yaml',
      'U+007F inside a comment is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      # a note\u007fx\n' + TAIL })
    ),
    t3(
      'plain-yaml',
      'U+0080 inside a comment is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      # a note\u0080x\n' + TAIL })
    ),
    t3(
      'plain-yaml',
      'a byte order mark at the start of a file is reported',
      'plain-yaml',
      '\ufeff' + wf()
    ),

    // ---- a context name is read in every spelling the rules name ----
    t3(
      'plain-yaml',
      'a . then white space then * after the context name github.event, in a join on a checkout ref, in a workflow_run workflow with no job if, is reported',
      'plain-yaml',
      wf({
        on: RUN_ON,
        steps: checkoutWith("          ref: ${{ join(github.event . *.head_sha, '') }}\n") + TAIL,
      })
    ),
    t3(
      'plain-yaml',
      'a . then * with no white space after the context name github.event, in a join on a checkout ref, in a workflow_run workflow with no job if, is reported',
      'plain-yaml',
      wf({
        on: RUN_ON,
        steps: checkoutWith("          ref: ${{ join(github.event.*.head_sha, '') }}\n") + TAIL,
      })
    ),
    t3(
      'plain-yaml',
      'toJSON(GITHUB) in capital letters in an env value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + secretEnv('${{ toJSON(GITHUB) }}') })
    ),
    t3(
      'plain-yaml',
      'toJSON(github) with white space inside the brackets in an env value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + secretEnv('${{ toJSON( github ) }}') })
    ),
    t3(
      'plain-yaml',
      'github as the second argument of format in an env value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + secretEnv("${{ format('{0}', github) }}") })
    ),
    t3(
      'plain-yaml',
      'github as the first argument of format in an env value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + secretEnv("${{ format(github, '{0}') }}") })
    ),
    t3(
      OWN,
      'env . SHA with white space on both sides of the dot on a checkout ref, in a workflow_run workflow with no job if, is reported',
      OWN,
      wf({ on: RUN_ON, steps: checkoutWith('          ref: ${{ env . SHA }}\n') + TAIL })
    ),
    t3(
      OWN,
      'ENV.SHA in capital letters on a checkout ref, in a workflow_run workflow with no job if, is reported',
      OWN,
      wf({ on: RUN_ON, steps: checkoutWith('          ref: ${{ ENV.SHA }}\n') + TAIL })
    ),
    t3(
      'no-persisted-token',
      'persist-credentials: false under a with that stands under the env of a checkout step is reported',
      'no-persisted-token',
      wf({
        steps:
          `      - uses: actions/checkout@${SHA} # v4.2.2\n        env:\n          with:\n            persist-credentials: false\n` +
          TAIL,
      })
    ),
    t3(
      'plain-yaml',
      "github.actor != 'github' in the if of a job passes",
      null,
      wf({ job: "    if: github.actor != 'github'\n" })
    ),
    t3(
      'plain-yaml',
      "github.actor != 'github' in the if of a step passes",
      null,
      wf({ steps: CHECKOUT + "      - if: github.actor != 'github'\n        run: echo ok\n" })
    ),
    t3(
      'plain-yaml',
      "'wip.*' as a quoted string in contains in the if of a job passes",
      null,
      wf({ job: "    if: ${{ contains(github.ref, 'wip.*') }}\n" })
    ),
    t3(
      'plain-yaml',
      "'wip.*' as a quoted string in contains in an env value passes",
      null,
      wf({ steps: CHECKOUT + secretEnv("${{ contains(github.ref, 'wip.*') }}") })
    ),
    t3(
      OWN,
      'GITHUB.sha in capital letters on a checkout ref, in a workflow_run workflow with no job if, passes',
      null,
      wf({ on: RUN_ON, steps: checkoutWith('          ref: ${{ GITHUB.sha }}\n') + TAIL })
    ),
    t3(
      OWN,
      'a checkout ref whose quoted string holds the word env and whose only context is github, in a workflow_run workflow with no job if, passes',
      null,
      wf({
        on: RUN_ON,
        steps: checkoutWith("          ref: ${{ format('env.{0}', github.sha) }}\n") + TAIL,
      })
    ),
    t3(
      OWN,
      'a checkout ref whose quoted string holds a dotted word and whose only context is github, in a workflow_run workflow with no job if, passes',
      null,
      wf({
        on: RUN_ON,
        steps:
          checkoutWith("          ref: ${{ format('refs/tags/v1.{0}', github.run_number) }}\n") +
          TAIL,
      })
    ),

    // ---- a line of structure holds no backslash beside a double quote ----
    t3(
      'plain-yaml',
      'a \\u escape in a double-quoted env value is reported',
      'plain-yaml',
      wf({ on: PR, steps: CHECKOUT + secretEnv('"${{ \\u0073ecrets.SOME_TOKEN }}"') })
    ),
    {
      // The line still names a secret, so the pull_request rule reports it too.
      name: 'plain-yaml: a \\n escape in a double-quoted env value is reported',
      rule: 'plain-yaml',
      also: ['pr-no-secrets'],
      src: wf({ on: PR, steps: CHECKOUT + secretEnv('"${{ secrets.SOME\\nTOKEN }}"') }),
    },
    t3(
      'plain-yaml',
      'an escape in a double-quoted item of a list is reported',
      'plain-yaml',
      wf({
        on: PR,
        job: '    strategy:\n      matrix:\n        v:\n          - "\\x24{{ secrets.SOME_TOKEN }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'an escape in a double-quoted item of a one-line env, in a dispatch job with no if, is reported',
      'plain-yaml',
      wf({
        on: DISPATCH,
        steps:
          CHECKOUT +
          '      - run: echo ok\n        env: { P: "\\x24{{ secrets.PROD_READONLY_DATABASE_URL }}" }\n',
      })
    ),
    t3(
      'plain-yaml',
      'an escape in a name of a secret in a double-quoted item of a one-line env, in a pull_request workflow, is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps:
          CHECKOUT + '      - run: echo ok\n        env: { T: "${{ \\x73ecrets.SOME_TOKEN }}" }\n',
      })
    ),
    t3(
      'plain-yaml',
      'an escape in a double-quoted item of a one-line with, in a pull_request workflow, is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps:
          CHECKOUT +
          SETUP_NODE_WITH('{ node-version: 24, token: "\\x24{{ secrets.SOME_TOKEN }}" }'),
      })
    ),
    t3(
      'plain-yaml',
      'an escape in a double-quoted key is reported',
      'plain-yaml',
      wf({ job: '    env:\n      "a\\x41": 1\n' })
    ),
    t3(
      'plain-yaml',
      'a double quote and a backslash in the comment at the end of a line are reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - name: a # say "a\\nb"\n        run: echo ok\n' })
    ),
    t3(
      'plain-yaml',
      'a double quote and a backslash in a plain one-line run value are reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo "a\\nb"\n' })
    ),
    t3(
      'plain-yaml',
      'a backslash with no double quote in a plain one-line run value passes',
      null,
      wf({ steps: CHECKOUT + '      - run: echo a\\b\n' })
    ),
    t3(
      'plain-yaml',
      'a double quote with no backslash in a plain one-line run value passes',
      null,
      wf({ steps: CHECKOUT + '      - run: echo "a b"\n' })
    ),
    t3(
      'plain-yaml',
      'a double quote with no backslash in the comment at the end of a line passes',
      null,
      wf({ steps: CHECKOUT + '      - name: a # say "a b"\n        run: echo ok\n' })
    ),
    t3(
      'plain-yaml',
      'a backslash with no double quote in the comment at the end of a line passes',
      null,
      wf({ steps: CHECKOUT + '      - name: a # say a\\b\n        run: echo ok\n' })
    ),
    t3(
      'plain-yaml',
      'a double-quoted item of a list with no backslash passes',
      null,
      wf({ job: '    strategy:\n      matrix:\n        v:\n          - "a b"\n' })
    ),
    t3(
      'plain-yaml',
      'a single-quoted item of a list with a backslash passes',
      null,
      wf({ job: "    strategy:\n      matrix:\n        v:\n          - 'a\\b'\n" })
    ),
    t3(
      'plain-yaml',
      'a double-quoted item of a one-line env with no backslash passes',
      null,
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { A: "a b" }\n' })
    ),
    t3(
      'plain-yaml',
      'a single-quoted item of a one-line env with a backslash passes',
      null,
      wf({ steps: CHECKOUT + "      - run: echo ok\n        env: { A: 'a\\b' }\n" })
    ),
    t3(
      'plain-yaml',
      'a double-quoted item of a one-line with with no backslash passes',
      null,
      wf({ steps: CHECKOUT + SETUP_NODE_WITH('{ node-version: 24, registry-url: "https://x" }') })
    ),
    t3(
      'plain-yaml',
      'a single-quoted item of a one-line with with a backslash passes',
      null,
      wf({ steps: CHECKOUT + SETUP_NODE_WITH("{ node-version: 24, registry-url: 'a\\b' }") })
    ),
    t3(
      'plain-yaml',
      'a double quote and a backslash in a comment line pass',
      null,
      wf({ steps: CHECKOUT + '      # say "a\\nb"\n' + TAIL })
    ),
    t3(
      'plain-yaml',
      'a double quote and a backslash in the body of a folded env value pass',
      null,
      wf({
        steps:
          CHECKOUT +
          '      - run: echo ok\n        env:\n          A: |\n            say "a\\nb"\n',
      })
    ),

    // ---- a quoted value closes on its line ----
    ...(
      [
        ['a double-quoted', '"'],
        ['a single-quoted', "'"],
      ] as [string, string][]
    ).flatMap(([what, q]) => [
      t3(
        'plain-yaml',
        `${what} run value left open, with the next line at the column of the key, is reported`,
        'plain-yaml',
        wf({
          on: PR,
          steps:
            CHECKOUT +
            `      - run: ${q}echo a\n        \${{ github.event.pull_request.title }}${q}\n`,
        })
      ),
      t3(
        'plain-yaml',
        `${what} run value left open, with the next line deeper than the key, is reported`,
        'plain-yaml',
        wf({
          on: PR,
          steps:
            CHECKOUT +
            `      - run: ${q}echo a\n          \${{ github.event.pull_request.title }}${q}\n`,
        })
      ),
      t3(
        'plain-yaml',
        `${what} input of a checkout left open, with the next line at the column of the key, is reported`,
        'plain-yaml',
        wf({
          steps:
            `      - uses: actions/checkout@${SHA} # v4.4.0\n        with:\n          path: ${q}src\n` +
            `          persist-credentials: false\n          ${q}\n`,
        })
      ),
      {
        // The open value swallows the persist-credentials line, so the checkout is reported too.
        name: `plain-yaml: ${what} input of a checkout left open, with the next line deeper than the key, is reported`,
        rule: 'plain-yaml' as Rule,
        also: ['no-persisted-token' as Rule],
        src: wf({
          steps:
            `      - uses: actions/checkout@${SHA} # v4.4.0\n        with:\n          path: ${q}src\n` +
            `            persist-credentials: false\n            ${q}\n`,
        }),
      },
      t3(
        'plain-yaml',
        `${what} item of a list left open, with the next line at the column of the item, is reported`,
        'plain-yaml',
        wf({ on: `  push:\n    branches:\n      - ${q}dev\n      - master${q}\n` })
      ),
      t3(
        'plain-yaml',
        `${what} item of a list left open, with the next line deeper than the item, is reported`,
        'plain-yaml',
        wf({ on: `  push:\n    branches:\n      - ${q}dev\n          master${q}\n` })
      ),
      t3(
        'plain-yaml',
        `text after the closing quote of ${what} value is reported`,
        'plain-yaml',
        wf({ steps: CHECKOUT + `      - name: ${q}a${q} b\n        run: echo ok\n` })
      ),
      t3(
        'plain-yaml',
        `text after the closing quote of ${what} item of a list is reported`,
        'plain-yaml',
        wf({ on: `  push:\n    branches:\n      - ${q}dev${q} more\n` })
      ),
      t3(
        'plain-yaml',
        `${what} value with a comment after the closing quote passes`,
        null,
        wf({ steps: CHECKOUT + `      - name: ${q}a b${q} # note\n        run: echo ok\n` })
      ),
      t3(
        'plain-yaml',
        `${what} item of a list with a comment after the closing quote passes`,
        null,
        wf({ on: `  push:\n    branches:\n      - ${q}dev${q} # note\n` })
      ),
    ]),
    t3(
      'plain-yaml',
      'a double-quoted value that ends with a single quote is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - name: "a\'\n        run: echo ok\n' })
    ),
    t3(
      'plain-yaml',
      'a single-quoted value that ends with a pair of single quotes is left open and is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + "      - name: 'a''\n        run: echo ok\n" })
    ),
    t3(
      'plain-yaml',
      'a single-quoted value with a pair of single quotes inside it passes',
      null,
      wf({ steps: CHECKOUT + "      - name: 'it''s ok'\n        run: echo ok\n" })
    ),
    t3(
      'plain-yaml',
      'a single-quoted run value with a pair of single quotes inside it passes',
      null,
      wf({ steps: CHECKOUT + "      - run: 'echo it''s ok'\n" })
    ),
    t3(
      'plain-yaml',
      'a single-quoted item of a list with a pair of single quotes inside it passes',
      null,
      wf({ on: "  push:\n    branches:\n      - 'it''s'\n" })
    ),
    t3(
      'plain-yaml',
      'a plain value that holds a double quote after its first character passes',
      null,
      wf({ steps: CHECKOUT + '      - name: a "b\n        run: echo ok\n' })
    ),
    t3(
      'plain-yaml',
      'a one-line env with one double quote is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { A: "a, B: b }\n' })
    ),
    t3(
      'plain-yaml',
      'a one-line env with one single quote is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + "      - run: echo ok\n        env: { A: 'a, B: b }\n" })
    ),
    t3(
      'plain-yaml',
      'a one-line with with one double quote is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + SETUP_NODE_WITH('{ node-version: 24, registry-url: "x }') })
    ),
    t3(
      'plain-yaml',
      'a one-line env with an even count of double quotes and of single quotes passes',
      null,
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { A: "a b", B: \'c d\' }\n' })
    ),

    // ---- an input name is lower case ----
    t3(
      'plain-yaml',
      'Ref as a key under the with of a checkout is reported',
      'plain-yaml',
      wf({ steps: checkoutWith('          Ref: main\n') + TAIL })
    ),
    {
      // The input is read as ref as well, and the job takes the head of the triggering run.
      name: 'plain-yaml: Ref as a key under the with of a checkout, with an env expression, in a workflow_run workflow with no job if, is reported',
      rule: 'plain-yaml',
      also: [OWN],
      src: wf({ on: RUN_ON, steps: checkoutWith('          Ref: ${{ env.SHA }}\n') + TAIL }),
    },
    t3(
      'plain-yaml',
      'Token as a key under the with of a checkout is reported',
      'plain-yaml',
      wf({ steps: checkoutWith('          Token: x\n') + TAIL })
    ),
    t3(
      'plain-yaml',
      'Token as a key under the with of a step that is not a checkout is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + SETUP_NODE('          Token: x\n') })
    ),
    {
      // A one-line with on a checkout is reported by the token rule as well.
      name: 'plain-yaml: Ref as a name in a one-line with on a checkout is reported',
      rule: 'plain-yaml',
      also: ['no-persisted-token'],
      src: wf({
        steps:
          `      - uses: actions/checkout@${SHA} # v4.2.2\n        with: { Ref: main, fetch-depth: 0 }\n` +
          TAIL,
      }),
    },
    t3(
      'plain-yaml',
      'Token as a name in a one-line with is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + SETUP_NODE_WITH('{ node-version: 24, Token: x }') })
    ),
    t3(
      'plain-yaml',
      'a value with a capital letter under the with of a checkout passes',
      null,
      wf({ steps: checkoutWith('          ref: Main\n') + TAIL })
    ),
    t3(
      'plain-yaml',
      'a value with a capital letter in a one-line with passes',
      null,
      wf({ steps: CHECKOUT + SETUP_NODE_WITH('{ node-version: 24, registry-url: Main }') })
    ),
    t3(
      'plain-yaml',
      'a key with a capital letter one level deeper than the with of a step passes',
      null,
      wf({
        steps: CHECKOUT + SETUP_NODE('          extra:\n            Token: x\n'),
      })
    ),
    t3(
      'plain-yaml',
      'a name in capital letters in the env of a step passes',
      null,
      wf({
        steps:
          CHECKOUT + '      - run: echo ok\n        env:\n          Ref: a\n          TOKEN: b\n',
      })
    ),
    t3(
      'plain-yaml',
      'a name in capital letters in a one-line env passes',
      null,
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { Ref: a, TOKEN: b }\n' })
    ),

    // ---- a checkout input stands on the line of its key ----
    ...(
      [
        ['>-', '>-'],
        ['|', '|'],
        ['>', '>'],
        ['|-', '|-'],
      ] as [string, string][]
    ).flatMap(([what, header]) => [
      t3(
        'plain-yaml',
        `ref: ${what} on a checkout, with a github context on the body line, in a workflow_run workflow with no job if, is reported`,
        'plain-yaml',
        wf({
          on: RUN_ON,
          steps:
            checkoutWith(
              `          ref: ${header}\n            \${{ github.event.workflow_run.head_sha }}\n`
            ) + TAIL,
        })
      ),
      t3(
        'plain-yaml',
        `ref: ${what} on a checkout, with an env context on the body line, in a workflow_run workflow with no job if, is reported`,
        'plain-yaml',
        wf({
          on: RUN_ON,
          steps: checkoutWith(`          ref: ${header}\n            \${{ env.SHA }}\n`) + TAIL,
        })
      ),
    ]),
    t3(
      'plain-yaml',
      'path: | on a checkout, in a push workflow, is reported',
      'plain-yaml',
      wf({ steps: checkoutWith('          path: |\n            src\n') + TAIL })
    ),
    t3(
      'plain-yaml',
      'a block scalar input under the with of a step that is not a checkout passes',
      null,
      wf({
        steps:
          CHECKOUT +
          '      - uses: ./.github/actions/local\n        with:\n          script: |\n            echo a\n',
      })
    ),
    t3(
      'plain-yaml',
      'a block scalar in the env of a checkout step passes',
      null,
      wf({
        steps: checkoutWith('') + '        env:\n          NOTE: |\n            a note\n' + TAIL,
      })
    ),
    t3(
      'plain-yaml',
      'a plain ref on a checkout, with a github expression on the line of its key, passes',
      null,
      wf({
        on: RUN_ON,
        job: OWN_JOB_IF,
        steps: checkoutWith('          ref: ${{ github.sha }}\n') + TAIL,
      })
    ),

    // ---- a checkout repository under workflow_run ----
    t3(
      OWN,
      'a checkout repository that reads an env expression, in a workflow_run workflow with no job if, is reported',
      OWN,
      wf({
        on: RUN_ON,
        steps: checkoutWith('          repository: ${{ env.REPO }}\n') + TAIL,
      })
    ),
    t3(
      OWN,
      'a checkout repository that reads the head repository of the triggering run, in a workflow_run workflow with no job if, is reported',
      OWN,
      wf({
        on: RUN_ON,
        steps:
          checkoutWith(
            '          repository: ${{ github.event.workflow_run.head_repository.full_name }}\n'
          ) + TAIL,
      })
    ),
    t3(
      OWN,
      'a checkout repository with no expression, in a workflow_run workflow with no job if, passes',
      null,
      wf({
        on: RUN_ON,
        steps: checkoutWith('          repository: dorado-metals/exchange\n') + TAIL,
      })
    ),
    t3(
      OWN,
      'a checkout repository that reads an env expression, in a workflow that push starts, passes',
      null,
      wf({ steps: checkoutWith('          repository: ${{ env.REPO }}\n') + TAIL })
    ),
    t3(
      OWN,
      'a checkout repository that reads an env expression, in a workflow_run workflow whose job if holds the three terms, passes',
      null,
      wf({
        on: RUN_ON,
        job: OWN_JOB_IF,
        steps: checkoutWith('          repository: ${{ env.REPO }}\n') + TAIL,
      })
    ),

    // ---- a run text reads the contexts the rule names ----
    ...(
      [
        ['env', 'env.NAME'],
        ['steps', 'steps.meta.outputs.value'],
        ['needs', 'needs.guard.outputs.value'],
        ['inputs', 'inputs.value'],
        ['vars', 'vars.NAME'],
        ['matrix', 'matrix.value'],
      ] as [string, string][]
    ).flatMap(([what, expr]) => [
      t3(
        'no-event-in-run',
        `the ${what} context in an expression of a run block is reported`,
        'no-event-in-run',
        wf({ steps: CHECKOUT + `      - run: |\n          echo "\${{ ${expr} }}"\n` })
      ),
      t3(
        'no-event-in-run',
        `the ${what} context in an expression of an env value passes`,
        null,
        wf({ steps: CHECKOUT + secretEnv('${{ ' + expr + ' }}') })
      ),
    ]),
    t3(
      'no-event-in-run',
      'the env context in an expression of a plain one-line run value is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + stepRun('echo "${{ env.NAME }}"') })
    ),
    t3(
      'no-event-in-run',
      'the inputs context in an expression of a run value of a composite action is reported',
      'no-event-in-run',
      ACTION('echo "${{ inputs.value }}"'),
      'action'
    ),
    t3(
      'no-event-in-run',
      'the env context in capital letters in an expression of a run block is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + '      - run: |\n          echo "${{ ENV.NAME }}"\n' })
    ),
    t3(
      'no-event-in-run',
      'the env context with white space before the dot in an expression of a run block is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + '      - run: |\n          echo "${{ env .NAME }}"\n' })
    ),
    t3(
      'no-event-in-run',
      'github.sha in an expression of a run block passes',
      null,
      wf({ steps: CHECKOUT + '      - run: |\n          echo "${{ github.sha }}"\n' })
    ),
    t3(
      'no-event-in-run',
      'runner.temp in an expression of a run block passes',
      null,
      wf({ steps: CHECKOUT + '      - run: |\n          echo "${{ runner.temp }}"\n' })
    ),
    t3(
      'no-event-in-run',
      'github.sha and runner.temp in expressions of a plain one-line run value pass',
      null,
      wf({ steps: CHECKOUT + stepRun('echo "${{ github.sha }} ${{ runner.temp }}"') })
    ),
    t3(
      'no-event-in-run',
      'the steps context in an outputs value of a job passes',
      null,
      wf({ job: '    outputs:\n      value: ${{ steps.meta.outputs.value }}\n' })
    ),
    t3(
      'no-event-in-run',
      'the needs context in the if of a job passes',
      null,
      wf({ job: "    if: ${{ needs.guard.outputs.value == 'true' }}\n" })
    ),

    // ---- an event name is lower case ----
    t3(
      'plain-yaml',
      'PULL_REQUEST as a child of on is reported',
      'plain-yaml',
      wf({ on: '  PULL_REQUEST:\n' })
    ),
    t3(
      'plain-yaml',
      'Push as a child of on is reported',
      'plain-yaml',
      wf({ on: '  Push:\n    branches: [dev]\n' })
    ),
    {
      // The reader reads a name in a list, in a mapping and on its own as a trigger name.
      name: 'plain-yaml: Push in a one-line list of events is reported',
      rule: 'plain-yaml',
      also: ['known-triggers'],
      src: wf().replace(DEFAULT_ON, 'on: [Push]\n'),
    },
    {
      name: 'plain-yaml: Push as the only event, written on the line of on, is reported',
      rule: 'plain-yaml',
      also: ['known-triggers'],
      src: wf().replace(DEFAULT_ON, 'on: Push\n'),
    },
    {
      name: 'plain-yaml: Push as a name in a one-line mapping of events is reported',
      rule: 'plain-yaml',
      also: ['known-triggers'],
      src: wf().replace(DEFAULT_ON, 'on: { Push: { branches: [dev] } }\n'),
    },
    t3(
      'plain-yaml',
      'push and pull_request in lower case as children of on pass',
      null,
      wf({ on: '  push:\n    branches: [dev]\n  pull_request:\n' })
    ),

    // ---- more forms of the same conditions ----
    t3(
      'plain-yaml',
      'an escape in a double-quoted item of a one-line list is reported',
      'plain-yaml',
      wf({ on: '  push:\n    branches: [ "a\\x41" ]\n' })
    ),
    t3(
      'plain-yaml',
      'a plain item of a list with a backslash and no double quote passes',
      null,
      wf({ job: '    strategy:\n      matrix:\n        v:\n          - a\\b\n' })
    ),
    t3(
      'plain-yaml',
      'a single-quoted value that holds a double quote and a backslash is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + "      - name: 'a\"b\\c'\n        run: echo ok\n" })
    ),
    t3(
      'plain-yaml',
      'a one-line with with one single quote is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + SETUP_NODE_WITH("{ node-version: 24, registry-url: 'x }") })
    ),
    t3(
      'plain-yaml',
      'a one-line list with one double quote is reported',
      'plain-yaml',
      wf({ on: '  push:\n    branches: ["a, b]\n' })
    ),
    t3(
      'plain-yaml',
      'nodeVersion with a capital letter in the middle, under the with of a step, is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + SETUP_NODE('          nodeVersion: 24\n') })
    ),
    t3(
      'plain-yaml',
      'TOKEN in capital letters under the with of a step is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + SETUP_NODE('          TOKEN: x\n') })
    ),
    t3(
      'plain-yaml',
      'nodeVersion with a capital letter in the middle, in a one-line with, is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + SETUP_NODE_WITH('{ nodeVersion: 24 }') })
    ),
    t3(
      'plain-yaml',
      'Token as a key under the with of a step of a composite action is reported',
      'plain-yaml',
      'name: fixture\ndescription: fixture\nruns:\n  using: composite\n  steps:\n' +
        '    - uses: ./.github/actions/local\n      with:\n        Token: x\n',
      'action'
    ),
    ...(
      [
        ['|2', '|2', '            ${{ env.SHA }}\n'],
        ['>+', '>+', '            ${{ env.SHA }}\n'],
      ] as [string, string, string][]
    ).map(([what, header, body]) =>
      t3(
        'plain-yaml',
        `ref: ${what} on a checkout, with an env context on the body line, in a workflow_run workflow with no job if, is reported`,
        'plain-yaml',
        wf({ on: RUN_ON, steps: checkoutWith(`          ref: ${header}\n${body}`) + TAIL })
      )
    ),
    t3(
      'plain-yaml',
      'a block header as the value of a key one level deeper than the with of a checkout passes',
      null,
      wf({
        steps: checkoutWith('          extra:\n            note: |\n              a note\n') + TAIL,
      })
    ),
    t3(
      'plain-yaml',
      'a block scalar input under the with of actions/setup-node passes',
      null,
      wf({ steps: CHECKOUT + SETUP_NODE('          registry-url: |\n            https://x\n') })
    ),
    t3(
      OWN,
      'a checkout repository with an env expression inside a plain text, in a workflow_run workflow with no job if, is reported',
      OWN,
      wf({
        on: RUN_ON,
        steps: checkoutWith('          repository: dorado-metals/${{ env.REPO }}\n') + TAIL,
      })
    ),
    t3(
      OWN,
      'a checkout repository that reads a step output, in a workflow_run workflow with no job if, is reported',
      OWN,
      wf({
        on: RUN_ON,
        steps: checkoutWith('          repository: ${{ steps.meta.outputs.repo }}\n') + TAIL,
      })
    ),
    t3(
      'no-event-in-run',
      'the env context in an expression of a folded run block is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + '      - run: >-\n          echo "${{ env.NAME }}"\n' })
    ),
    t3(
      'no-event-in-run',
      'the env context in an expression in a comment line of a run block is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + '      - run: |\n          # ${{ env.NAME }}\n          echo ok\n' })
    ),
    t3(
      'no-event-in-run',
      'the env context beside github.sha in one expression of a run block is reported',
      'no-event-in-run',
      wf({
        steps: CHECKOUT + '      - run: |\n          echo "${{ github.sha || env.NAME }}"\n',
      })
    ),
    t3(
      'no-event-in-run',
      'the env context in an expression of a with value passes',
      null,
      wf({
        steps:
          CHECKOUT +
          '      - uses: ./.github/actions/local\n        with:\n          key: ${{ env.NAME }}\n',
      })
    ),
    t3(
      'no-event-in-run',
      'the word env inside a quoted string in an expression of a run block passes',
      null,
      wf({
        steps:
          CHECKOUT + '      - run: |\n          echo "${{ format(\'env.{0}\', github.sha) }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'pull_Request with a capital letter in the middle as a child of on is reported',
      'plain-yaml',
      wf({ on: '  pull_Request:\n' })
    ),
    t3(
      'plain-yaml',
      'a key with a capital letter one level deeper than a child of on passes',
      null,
      wf({ on: '  push:\n    Branches: [dev]\n' })
    ),
    t3(
      'no-event-in-run',
      'the env context in a run block, with the env value taken from an event expression of the step, is reported',
      'no-event-in-run',
      wf({
        on: PR,
        steps:
          CHECKOUT +
          '      - run: |\n          echo "${{ env.T }}"\n        env:\n          T: ${{ github.event.pull_request.title }}\n',
      })
    ),
    t3(
      'no-event-in-run',
      'the job context in an expression of a run block is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + '      - run: |\n          echo "${{ job.status }}"\n' })
    ),
    t3(
      'no-event-in-run',
      'a secrets expression in a run block of a push workflow is not an event read and passes',
      null,
      wf({
        steps: CHECKOUT + '      - run: |\n          echo "${{ secrets.SOME_TOKEN }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'a one-line env with a single quote inside a double-quoted value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { A: "it\'s" }\n' })
    ),
    t3(
      OWN,
      'a checkout repository that reads github.repository, in a workflow_run workflow with no job if, is reported',
      OWN,
      wf({
        on: RUN_ON,
        steps: checkoutWith('          repository: ${{ github.repository }}\n') + TAIL,
      })
    ),
    t3(
      OWN,
      'a checkout repository that reads github.repository, in a workflow that push starts, passes',
      null,
      wf({ steps: checkoutWith('          repository: ${{ github.repository }}\n') + TAIL })
    ),
    {
      // The reader reads a name in a list as a trigger name.
      name: 'plain-yaml: Push as an item of a block list of events is reported',
      rule: 'plain-yaml',
      also: ['known-triggers'],
      src: wf({ on: '  - Push\n' }),
    },

    // ---- a context counts with or without a name after it ----
    t3(
      'no-event-in-run',
      'toJSON(env) in an expression of a plain one-line run value, with an env name on the step, in a pull_request workflow, is reported',
      'no-event-in-run',
      wf({
        on: PR,
        steps:
          CHECKOUT +
          "      - run: echo '${{ toJSON(env) }}'\n        env:\n          NAME: value\n",
      })
    ),
    t3(
      'no-event-in-run',
      'toJSON(inputs) in an expression of a plain one-line run value, in a workflow_dispatch workflow, is reported',
      'no-event-in-run',
      wf({ on: DISPATCH, steps: CHECKOUT + stepRun("echo '${{ toJSON(inputs) }}'") })
    ),
    t3(
      'no-event-in-run',
      'toJSON(steps) in an expression of a plain one-line run value is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + stepRun("echo '${{ toJSON(steps) }}'") })
    ),
    t3(
      'no-event-in-run',
      'contains(toJSON(needs), 1) in an expression of a plain one-line run value is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + stepRun("echo '${{ contains(toJSON(needs), 1) }}'") })
    ),
    t3(
      'no-event-in-run',
      'toJSON(env) in an expression of a run block, with an env name on the step, in a pull_request workflow, is reported',
      'no-event-in-run',
      wf({
        on: PR,
        steps:
          CHECKOUT +
          "      - run: |\n          echo '${{ toJSON(env) }}'\n        env:\n          NAME: value\n",
      })
    ),
    t3(
      'no-event-in-run',
      'toJSON(vars) in an expression of a plain one-line run value is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + stepRun("echo '${{ toJSON(vars) }}'") })
    ),
    t3(
      'no-event-in-run',
      'toJSON(matrix) in an expression of a plain one-line run value is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + stepRun("echo '${{ toJSON(matrix) }}'") })
    ),
    t3(
      'no-event-in-run',
      'toJSON(job) in an expression of a plain one-line run value is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + stepRun("echo '${{ toJSON(job) }}'") })
    ),
    t3(
      'no-event-in-run',
      'toJSON(ENV) in capital letters in an expression of a plain one-line run value is reported',
      'no-event-in-run',
      wf({ steps: CHECKOUT + stepRun("echo '${{ toJSON(ENV) }}'") })
    ),
    t3(
      'no-event-in-run',
      'toJSON(runner) in an expression of a plain one-line run value passes',
      null,
      wf({ steps: CHECKOUT + stepRun("echo '${{ toJSON(runner) }}'") })
    ),
    t3(
      'no-event-in-run',
      'true as a word in an expression of a plain one-line run value passes',
      null,
      wf({ steps: CHECKOUT + stepRun('echo "${{ runner.os == \'Linux\' && true }}"') })
    ),
    t3(
      'no-event-in-run',
      'false as a word in an expression of a plain one-line run value passes',
      null,
      wf({ steps: CHECKOUT + stepRun('echo "${{ runner.os == \'Linux\' || false }}"') })
    ),
    t3(
      'no-event-in-run',
      'null as a word in an expression of a plain one-line run value passes',
      null,
      wf({ steps: CHECKOUT + stepRun('echo "${{ github.sha != null }}"') })
    ),
    t3(
      'no-event-in-run',
      'a number as a word in an expression of a plain one-line run value passes',
      null,
      wf({ steps: CHECKOUT + stepRun('echo "${{ github.run_number > 1 }}"') })
    ),
    t3(
      'no-event-in-run',
      "hashFiles('**/pnpm-lock.yaml') in an expression of a plain one-line run value passes",
      null,
      wf({ steps: CHECKOUT + stepRun('echo "${{ hashFiles(\'**/pnpm-lock.yaml\') }}"') })
    ),
    t3(
      'no-event-in-run',
      'format with github.sha in an expression of a plain one-line run value passes',
      null,
      wf({ steps: CHECKOUT + stepRun('echo "${{ format(\'{0}\', github.sha) }}"') })
    ),
    t3(
      'no-event-in-run',
      'a context name inside a quoted string in an expression of a plain one-line run value passes',
      null,
      wf({ steps: CHECKOUT + stepRun('echo "${{ format(\'toJSON(env)\', github.sha) }}"') })
    ),
    t3(
      'no-event-in-run',
      'a context name that stands directly after a dot in an expression of a plain one-line run value passes',
      null,
      wf({ steps: CHECKOUT + stepRun('echo "${{ runner.env }}"') })
    ),
    t3(
      'plain-yaml',
      'toJSON(secrets) in an env value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + secretEnv('${{ toJSON(secrets) }}') })
    ),
    t3(
      'plain-yaml',
      'toJSON(SECRETS) in capital letters in an env value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + secretEnv('${{ toJSON(SECRETS) }}') })
    ),
    t3(
      'plain-yaml',
      'the bare word secrets in the if of a job, written without the expression braces, is reported',
      'plain-yaml',
      wf({ job: "    if: toJSON(secrets) == ''\n" })
    ),
    t3(
      'plain-yaml',
      'the bare word secrets as an argument in the if of a step, written without the expression braces, is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + "      - if: format('{0}', secrets) == ''\n        run: echo ok\n" })
    ),
    t3(
      'plain-yaml',
      'the bare word secrets in the if of a job, written with the expression braces, is reported',
      'plain-yaml',
      wf({ job: "    if: ${{ toJSON(secrets) != '' }}\n" })
    ),
    t3(
      'plain-yaml',
      'a backslash before the first double quote in a plain one-line run value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo a\\b "c"\n' })
    ),
    t3(
      'plain-yaml',
      'one double quote inside a plain item of a one-line env that closes on its line is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: echo ok\n        env: { A: b"c }\n' })
    ),

    // ---- an expression holds no backslash outside a quoted string ----
    t3(
      'plain-yaml',
      'a backslash before the env context in an expression of a run block, with an env name on the step, in a pull_request workflow, is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps:
          CHECKOUT +
          '      - run: |\n          echo "${{ \\env.T }}"\n        env:\n          T: x\n',
      })
    ),
    t3(
      'plain-yaml',
      'a backslash before the env context in an expression of a single-quoted one-line run value is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps: CHECKOUT + "      - run: 'echo ${{ \\env.T }}'\n        env:\n          T: x\n",
      })
    ),
    t3(
      'plain-yaml',
      'a backslash before the env context in an expression of a plain one-line run value is reported',
      'plain-yaml',
      wf({
        on: PR,
        steps: CHECKOUT + '      - run: echo ${{ \\env.T }}\n        env:\n          T: x\n',
      })
    ),
    t3(
      'plain-yaml',
      'a backslash before the env context in a checkout ref, in a workflow_run workflow with no job if, is reported',
      'plain-yaml',
      wf({ on: RUN_ON, steps: checkoutWith('          ref: ${{ \\env.SHA }}\n') + TAIL })
    ),
    t3(
      'plain-yaml',
      'a backslash before a function name in an expression of a run block is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: |\n          echo "${{ \\toJSON(runner) }}"\n' })
    ),
    t3(
      'plain-yaml',
      'a backslash between a context and its dot in an expression of a run block is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + '      - run: |\n          echo "${{ github\\.sha }}"\n' })
    ),
    t3(
      'plain-yaml',
      'a backslash in the if of a job, written without the expression braces, is reported',
      'plain-yaml',
      wf({ job: "    if: \\github.ref == 'refs/heads/dev'\n" })
    ),
    t3(
      'plain-yaml',
      'a backslash in the if of a step, written without the expression braces, is reported',
      'plain-yaml',
      wf({
        steps: CHECKOUT + "      - if: \\github.ref == 'refs/heads/dev'\n        run: echo ok\n",
      })
    ),
    t3(
      'plain-yaml',
      'a backslash in the if of a job, written with the expression braces, is reported',
      'plain-yaml',
      wf({ job: "    if: ${{ \\github.ref == 'refs/heads/dev' }}\n" })
    ),
    t3(
      'plain-yaml',
      'a backslash before a context in an expression of an env value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + secretEnv('${{ \\github.sha }}') })
    ),
    t3(
      'plain-yaml',
      'a backslash at the end of an expression of an env value is reported',
      'plain-yaml',
      wf({ steps: CHECKOUT + secretEnv('${{ github.sha \\}}') })
    ),
    t3(
      'plain-yaml',
      'a backslash inside a quoted string of an expression in a run block passes',
      null,
      wf({
        steps:
          CHECKOUT + '      - run: |\n          echo "${{ format(\'a\\b{0}\', runner.os) }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'a backslash inside a quoted string of an expression in an env value passes',
      null,
      wf({ steps: CHECKOUT + secretEnv("${{ format('a\\b{0}', runner.os) }}") })
    ),
    t3(
      'plain-yaml',
      'a backslash inside a quoted string of an expression in the if of a job, written without the expression braces, passes',
      null,
      wf({ job: "    if: contains(github.ref, 'a\\b')\n" })
    ),
    t3(
      'plain-yaml',
      'a backslash in a run block outside every expression passes',
      null,
      wf({
        steps: CHECKOUT + '      - run: |\n          printf \'%s\\n\' "${{ runner.os }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'a backslash at the end of a line of a run block, beside an expression, passes',
      null,
      wf({
        steps:
          CHECKOUT +
          '      - run: |\n          echo ${{ runner.os }} \\\n            ${{ github.sha }}\n',
      })
    ),
    t3(
      'no-event-in-run',
      'white space on both sides of the dot of github . sha and runner . temp in expressions of a plain one-line run value passes',
      null,
      wf({ steps: CHECKOUT + '      - run: echo "${{ github . sha }} ${{ runner . temp }}"\n' })
    ),
    t3(
      'no-event-in-run',
      'white space on both sides of the dot of github . sha and runner . temp in expressions of a run block passes',
      null,
      wf({
        steps:
          CHECKOUT + '      - run: |\n          echo "${{ github . sha }} ${{ runner . temp }}"\n',
      })
    ),
    t3(
      'plain-yaml',
      'a backslash before a context in an expression of a with input of a step that is not a checkout is reported',
      'plain-yaml',
      wf({
        steps:
          CHECKOUT +
          `      - uses: actions/setup-node@${SHA} # v4.4.0\n        with:\n          node-version: \${{ \\matrix.node }}\n`,
      })
    ),
    t3(
      'plain-yaml',
      'a backslash before a context in an expression of an outputs value of a job is reported',
      'plain-yaml',
      wf({
        job: '    outputs:\n      v: ${{ \\steps.a.outputs.b }}\n',
        steps: CHECKOUT + '      - id: a\n        run: echo ok\n',
      })
    ),
  ]
  cases.push(...third)

  // A fixture about an artifact, a cache or a download names an action that the known
  // list does not hold; it is judged on the rule it exercises, not on known-actions.
  const NAMES_OTHER_ACTION =
    /^\s*(?:-\s+)?uses:\s*actions\/(?:upload-artifact|download-artifact|cache)\b/m

  let bad = 0
  for (const c of cases) {
    const got = lintSource('fixture.yml', c.kind ?? 'workflow', c.src).filter(
      (f) =>
        !(
          f.rule === 'known-actions' &&
          c.rule !== 'known-actions' &&
          NAMES_OTHER_ACTION.test(c.src)
        )
    )
    const rules = [...new Set(got.map((f) => f.rule))]
    const ok =
      c.rule === null
        ? got.length === 0
        : rules.includes(c.rule) && rules.every((r) => r === c.rule || (c.also ?? []).includes(r))
    if (ok) {
      console.log(`  ok   ${c.name}`)
    } else {
      bad += 1
      console.error(`  FAIL ${c.name}`)
      console.error(
        `       expected ${
          c.rule === null
            ? 'no finding'
            : `only ${c.rule}${c.also?.length ? ` (${c.also.join(', ')} may stand beside it)` : ''}`
        }, got ` + (got.length ? got.map((f) => `${f.line} ${f.rule}`).join(', ') : 'no finding')
      )
    }
  }
  for (const rule of RULES) {
    const failing = cases.filter((c) => c.rule === rule).length
    if (!failing) {
      bad += 1
      console.error(`  FAIL ${rule} has no failing fixture`)
    }
  }

  // ---- the repository's own files, read as the lint reads them ----
  const ownSource = (rel: string): string | null => {
    try {
      return fs.readFileSync(path.join(ROOT, rel), 'utf8')
    } catch {
      return null
    }
  }
  const jobTimeouts = (src: string): { id: string; minutes: number | null }[] => {
    const L = readLines(src)
    return jobsOf(L).map((job) => {
      for (let i = job.head + 1; i < job.to; i++) {
        const l = L[i]!
        const k = kv(l)
        if (!l.block && l.indent === job.col && k && k.key === 'timeout-minutes') {
          const n = Number(unq(k.value))
          return { id: job.id, minutes: Number.isInteger(n) && n > 0 ? n : null }
        }
      }
      return { id: job.id, minutes: null }
    })
  }
  // The shell lines of every step that has `if: always()`.
  const alwaysRuns = (src: string): string => {
    const L = readLines(src)
    const out: string[] = []
    for (const st of stepsOf(L, jobsOf(L))) {
      let always = false
      for (let i = st.from; i < st.to; i++) {
        const k = kv(L[i]!)
        if (k && k.key === 'if' && k.col === st.col && /\balways\(\)/.test(k.value)) always = true
      }
      if (!always) continue
      for (let i = st.from; i < st.to; i++) {
        const l = L[i]!
        if (l.block ? l.owner === 'run' : kv(l)?.key === 'run') out.push(l.text)
      }
    }
    return out.join('\n')
  }
  // The script keeps the output of its child processes under
  // $RUNNER_TEMP/refresh-output in CI; the step that removes the dump removes
  // that directory too.
  const REMOVALS: [string, RegExp][] = [
    ['the dump ($DUMP_FILE)', /\brm\b[^\n]*\$\{?DUMP_FILE\b/],
    [
      'the child output ($RUNNER_TEMP/refresh-output)',
      /\brm\b[^\n]*\$\{?RUNNER_TEMP\}?\/refresh-output\b/,
    ],
  ]
  const removalsMissing = (src: string): string[] => {
    const text = alwaysRuns(src)
    return REMOVALS.filter(([, re]) => !re.test(text)).map(([what]) => what)
  }
  // The cache inputs of known actions in the jobs that read the production secret, as
  // text. The function is the one the rule calls.
  const cacheInSecretJobs = (src: string): string[] =>
    cacheInputs(readLines(src)).map(
      (c) =>
        `job ${c.job} reads the production secret and ${c.action} sets a cache input (line ${c.line})`
    )
  const ALWAYS = (run: string) => `      - if: always()\n        run: |\n${run}`
  const DUMP_RM = '          rm -f -- "$DUMP_FILE"\n'
  const OUTPUT_RM = '          rm -rf -- "$RUNNER_TEMP/refresh-output"\n'

  const CEILINGS: [string, number][] = [
    ['check.yml', 30],
    ['deploy-staging.yml', 20],
    ['refresh-staging.yml', 90],
  ]
  const own: { name: string; problems: string[] }[] = [
    {
      name: 'an if: always() step that removes the dump and the child output is accepted',
      problems: removalsMissing(wf({ steps: CHECKOUT + ALWAYS(DUMP_RM + OUTPUT_RM) })),
    },
    {
      name: 'an if: always() step that removes the dump only is missing the child output',
      problems: (() => {
        const m = removalsMissing(wf({ steps: CHECKOUT + ALWAYS(DUMP_RM) }))
        return m.length === 1 && m[0]!.includes('refresh-output')
          ? []
          : [`expected only the child output to be reported missing, got: ${m.join('; ')}`]
      })(),
    },
    {
      name: 'a step without if: always() that removes both is missing both',
      problems:
        removalsMissing(wf({ steps: CHECKOUT + `      - run: |\n${DUMP_RM}${OUTPUT_RM}` }))
          .length === 2
          ? []
          : ['expected both removals to be reported missing'],
    },
    {
      name: 'a check for a cache input in a job that reads the production secret sees one',
      problems: (() => {
        const m = cacheInSecretJobs(
          wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + SETUP_NODE(CACHE_PNPM) + PROD_ENV })
        )
        const none = cacheInSecretJobs(
          wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + SETUP_NODE('') + PROD_ENV })
        )
        return m.length === 1 && none.length === 0
          ? []
          : [`expected one cache input and then none, got ${m.length} and ${none.length}`]
      })(),
    },
    // The check of the lint's own files and the rule read a one-line with the same way.
    {
      name: 'the check for a cache input and the rule agree on the block form and on a one-line with',
      problems: (() => {
        const guarded = (steps: string) =>
          wf({ on: DISPATCH, job: MASTER_IF, steps: CHECKOUT + steps + PROD_ENV })
        const forms: [string, string, number][] = [
          ['the block form with a cache input', guarded(SETUP_NODE(CACHE_PNPM)), 1],
          [
            'a one-line with, cache last',
            guarded(SETUP_NODE_WITH('{ node-version: 24, cache: pnpm }')),
            1,
          ],
          [
            'a one-line with, cache first',
            guarded(SETUP_NODE_WITH('{ cache: pnpm, node-version: 24 }')),
            1,
          ],
          ['a one-line with and no cache', guarded(SETUP_NODE_WITH('{ node-version: 24 }')), 0],
          [
            'the block form with an upper-case cache input',
            guarded(SETUP_NODE('          CACHE: pnpm\n')),
            1,
          ],
          [
            'a one-line with, upper-case cache first',
            guarded(SETUP_NODE_WITH('{ CACHE: pnpm, node-version: 24 }')),
            1,
          ],
          [
            'a one-line with, mixed-case cache last',
            guarded(SETUP_NODE_WITH('{ node-version: 24, Cache: pnpm }')),
            1,
          ],
          [
            'a block with an upper-case cache-dependency-path and no cache',
            guarded(SETUP_NODE('          CACHE-DEPENDENCY-PATH: pnpm-lock.yaml\n')),
            0,
          ],
        ]
        return forms.flatMap(([what, src, want]) => {
          const check = cacheInSecretJobs(src).length
          const rule = lintSource('fixture.yml', 'workflow', src).filter(
            (f) => f.rule === CACHE_RULE
          ).length
          return check === want && rule === want
            ? []
            : [
                `${what}: wanted ${want} from both, the check gives ${check} and the rule gives ${rule}`,
              ]
        })
      })(),
    },
    // A ${{ that no }} closes on its line, in a block scalar body, is reported on the line where
    // it opens.
    (() => {
      const opens = (src: string): number => src.split('\n').findIndex((l) => l.includes('${{')) + 1
      const forms: [string, string][] = [
        ['a run block', wf({ steps: CHECKOUT + RUN_EXPR('secrets.SOME_TOKEN') })],
        ['a folded env value', wf({ steps: CHECKOUT + ENV_EXPR('secrets.SOME_TOKEN') })],
      ]
      return {
        name: 'an expression of three lines in a block scalar body is reported on the line where it opens',
        problems: forms.flatMap(([what, src]) => {
          const at = opens(src)
          const got = lintSource('fixture.yml', 'workflow', src)
            .filter((f) => f.rule === 'plain-yaml')
            .map((f) => f.line)
          return got.length === 1 && got[0] === at
            ? []
            : [
                `${what}: plain-yaml is expected on line ${at} only, got ${got.join(', ') || 'no line'}`,
              ]
        }),
      }
    })(),
    // The character check names the line the character stands on.
    (() => {
      const mid = wf({ steps: CHECKOUT + '      # a note\u0085x\n' + TAIL })
      const forms: [string, string, number][] = [
        ['a character on the first line', '# a note\u2028x\n' + wf(), 1],
        [
          'a character on a middle line',
          mid,
          mid.split('\n').findIndex((l) => l.includes('# a note')) + 1,
        ],
        ['a byte order mark at the start of the file', '\ufeff' + wf(), 1],
      ]
      return {
        name: 'a character that is not printable ASCII is reported on the line it stands on',
        problems: forms.flatMap(([what, src, at]) => {
          const lines = [
            ...new Set(
              lintSource('fixture.yml', 'workflow', src)
                .filter((f) => f.rule === 'plain-yaml')
                .map((f) => f.line)
            ),
          ]
          return lines.length === 1 && lines[0] === at
            ? []
            : [
                `${what}: plain-yaml is expected on line ${at} only, got ${lines.join(', ') || 'no line'}`,
              ]
        }),
      }
    })(),
    ...CEILINGS.map(([file, ceiling]) => {
      const src = ownSource(`.github/workflows/${file}`)
      return {
        name: `${file}: every job has a timeout-minutes of at most ${ceiling}`,
        problems:
          src === null
            ? [`${file} was not found under ${ROOT}`]
            : jobTimeouts(src)
                .filter((j) => j.minutes === null || j.minutes > ceiling)
                .map((j) =>
                  j.minutes === null
                    ? `job ${j.id} has no timeout-minutes`
                    : `job ${j.id} has timeout-minutes ${j.minutes}, over ${ceiling}`
                ),
      }
    }),
    (() => {
      const src = ownSource('.github/workflows/refresh-staging.yml')
      return {
        name: 'refresh-staging.yml: the if: always() step removes the dump and $RUNNER_TEMP/refresh-output',
        problems:
          src === null
            ? ['refresh-staging.yml was not found']
            : removalsMissing(src).map((what) => `no if: always() step removes ${what}`),
      }
    })(),
    // The refresh step reads its source from the environment (--from-env NAME): no
    // connection string is on a command line of the workflow.
    (() => {
      const src = ownSource('.github/workflows/refresh-staging.yml')
      const problems: string[] = []
      if (src === null) {
        problems.push('refresh-staging.yml was not found')
      } else {
        const calls = shellCommands(readLines(src)).filter((c) =>
          /^(?:pnpm\s+(?:--filter\s+\S+\s+)?(?:uat:refresh|refresh:staging)|node\s+\S*refresh-staging\.mjs)\b/.test(
            c.text.trim()
          )
        )
        if (calls.length === 0) problems.push('no run line calls the refresh script')
        for (const c of calls) {
          if (!/--from-env\s+[A-Z_][A-Z0-9_]*(?:\s|$)/.test(c.text)) {
            problems.push(`line ${c.n} does not read the source with --from-env <NAME>`)
          }
          if (/--from(?![-\w])/.test(c.text) || /\$\{?[A-Z][A-Z0-9_]*_URL\b/.test(c.text)) {
            problems.push(`line ${c.n} passes a connection string as an argument`)
          }
        }
      }
      return {
        name: 'refresh-staging.yml: the refresh step reads its source with --from-env and passes no connection string as an argument',
        problems,
      }
    })(),
    // The guard job only reads one variable and writes one output: five minutes.
    (() => {
      const GUARD_CEILING = 5
      const src = ownSource('.github/workflows/refresh-staging.yml')
      const guard = src === null ? undefined : jobTimeouts(src).find((j) => j.id === 'guard')
      return {
        name: `refresh-staging.yml: the guard job has a timeout-minutes of at most ${GUARD_CEILING}`,
        problems:
          src === null
            ? ['refresh-staging.yml was not found']
            : guard === undefined
              ? ['refresh-staging.yml has no job named guard']
              : guard.minutes === null || guard.minutes > GUARD_CEILING
                ? [
                    `job guard has timeout-minutes ${guard.minutes ?? 'unset'}, over ${GUARD_CEILING}`,
                  ]
                : [],
      }
    })(),
    // The job that reads the production secret saves no cache.
    (() => {
      const src = ownSource('.github/workflows/refresh-staging.yml')
      return {
        name: 'refresh-staging.yml: the job that reads the production secret sets no cache input',
        problems: src === null ? ['refresh-staging.yml was not found'] : cacheInSecretJobs(src),
      }
    })(),
  ]
  for (const o of own) {
    if (o.problems.length === 0) {
      console.log(`  ok   ${o.name}`)
    } else {
      bad += 1
      console.error(`  FAIL ${o.name}`)
      for (const p of o.problems) console.error(`       ${p}`)
    }
  }
  if (bad) {
    console.error(`\nself-test FAILED: ${bad} fixture check(s) did not behave`)
    process.exit(1)
  }
  console.log(`\n${cases.length} fixture(s): each rule has a failing one and a passing one\n`)

  const { selfTest } = await import('./lib/self-test-harness.ts')
  const ONE = { LINT_WORKFLOWS_FLOOR: '1' }
  await selfTest({
    script: import.meta.filename,
    cases: [
      {
        name: 'a finding prints as file:line rule requirement, for a file under workflows/',
        rootEnv: 'LINT_WORKFLOWS_ROOT',
        env: ONE,
        files: {
          '.github/workflows/a.yml': wf({
            steps: CHECKOUT + '      - uses: actions/setup-node@v4\n',
          }),
        },
        expect: 'fail',
        mustPrint: /^\.github\/workflows\/a\.yml:\d+ pinned-uses /m,
      },
      {
        name: 'a file under actions/ is read',
        rootEnv: 'LINT_WORKFLOWS_ROOT',
        env: ONE,
        files: { '.github/actions/x/action.yml': ACTION('npm i -g foo') },
        expect: 'fail',
        mustPrint: /^\.github\/actions\/x\/action\.yml:\d+ pinned-cli /m,
      },
      {
        name: 'a .yaml file is read',
        rootEnv: 'LINT_WORKFLOWS_ROOT',
        env: ONE,
        files: { '.github/workflows/b.yaml': wf({ permissions: '' }) },
        expect: 'fail',
        mustPrint: /^\.github\/workflows\/b\.yaml:\d+ permissions /m,
      },
      {
        name: 'a clean workflow and a clean action pass',
        rootEnv: 'LINT_WORKFLOWS_ROOT',
        env: ONE,
        files: {
          '.github/workflows/a.yml': wf(),
          '.github/actions/x/action.yml': ACTION('npm i -g foo@1.2.3'),
        },
        expect: 'pass',
        mustPrint: '0 finding(s)',
      },
      {
        name: 'the floor fires when the walk finds fewer files than the repository holds',
        rootEnv: 'LINT_WORKFLOWS_ROOT',
        env: ONE,
        files: { 'README.md': 'nothing here\n' },
        expect: 'fail',
        mustPrint: 'walk is broken',
      },
      {
        name: "the repository's own workflow files and actions are clean",
        env: { LINT_WORKFLOWS_ROOT: ROOT },
        expect: 'pass',
        mustPrint: '0 finding(s)',
      },
    ],
  })
}

// ---- the run ---------------------------------------------------------------

function walk(dir: string, out: string[] = []): string[] {
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return out
  }
  for (const name of names.sort()) {
    const full = path.join(dir, name)
    if (fs.statSync(full).isDirectory()) walk(full, out)
    else if (/\.ya?ml$/.test(name)) out.push(full)
  }
  return out
}

const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join('/')
const files: { file: string; kind: Kind }[] = [
  ...walk(path.join(ROOT, '.github', 'workflows')).map((f) => ({
    file: f,
    kind: 'workflow' as const,
  })),
  ...walk(path.join(ROOT, '.github', 'actions')).map((f) => ({ file: f, kind: 'action' as const })),
]

const FLOOR = Number(process.env.LINT_WORKFLOWS_FLOOR ?? 4)
if (files.length < FLOOR) {
  console.error(
    `lint:workflows read ${files.length} file(s) under .github/workflows/ and .github/actions/, ` +
      `expected at least ${FLOOR}. The walk is broken, not the workflows gone.`
  )
  process.exit(1)
}

const findings: Finding[] = []
for (const { file, kind } of files) {
  findings.push(...lintSource(rel(file), kind, fs.readFileSync(file, 'utf8')))
}
findings.sort(
  (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule)
)

console.log(`${files.length} file(s) read`)
for (const f of findings) console.error(`${f.file}:${f.line} ${f.rule} ${f.what}`)
console.log(`\n${findings.length} finding(s)`)

if (findings.length) {
  console.error(
    '\nlint:workflows failed. Each line above names a rule and what the file must hold ' +
      '(docs/waves/ci-hardening.md, section E).'
  )
  process.exit(1)
}
console.log('lint:workflows passed')
