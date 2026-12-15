import { test } from 'vitest'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const SRC = path.resolve(import.meta.dirname, '..', '..')
const SOURCE_FILE = /\.(ts|mjs|js|sql|html)$/

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'tests' && entry.name !== 'node_modules') walk(full, out)
    } else if (SOURCE_FILE.test(entry.name) && !entry.name.includes('.test.')) out.push(full)
  }
  return out
}

const FILES = walk(SRC)
const rel = (file: string): string => path.relative(SRC, file)

function linesMatching(test: (line: string) => boolean, files = FILES): string[] {
  return files.flatMap((file) =>
    fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .flatMap((line, index) => (test(line) ? [`${rel(file)}:${index + 1}  ${line.trim()}`] : []))
  )
}

test('no source file pads an order number to a fixed width', () => {
  assert.deepEqual(
    linesMatching((line) => /padStart\(\s*6\b/.test(line) && /order|number/i.test(line)),
    []
  )
})

test('no source file prints a spaced PO or SO prefix', () => {
  assert.deepEqual(
    linesMatching((line) => /\b(?:PO|SO) - /.test(line)),
    []
  )
})

const GONE = ['format', 'Order', 'Numbers'].join('')

test('the order number formatting module is gone and nothing names it', () => {
  assert.equal(fs.existsSync(path.join(SRC, 'shared', 'utils', `${GONE}.ts`)), false)
  assert.deepEqual(
    linesMatching((line) => line.includes(GONE)),
    []
  )
})

const MAIL_SQL = path.join(SRC, 'db', 'media', 'emails', 'sql')

test('every mail row statement reads the order reference through the shared fragment', () => {
  const statements = fs.readdirSync(MAIL_SQL).filter((name) => name.startsWith('content_'))
  assert.ok(statements.length >= 9, 'the mail row statements moved')
  const without = statements.filter(
    (name) =>
      !fs.readFileSync(path.join(MAIL_SQL, name), 'utf8').includes('/*__order_reference__*/')
  )
  assert.deepEqual(without, [])
})

test('no mail statement spells a PO or SO prefix of its own', () => {
  const files = fs.readdirSync(MAIL_SQL).map((name) => path.join(MAIL_SQL, name))
  assert.deepEqual(
    linesMatching((line) => /'(?:PO|SO)-'/.test(line), files),
    []
  )
})

const MAIL_DIRS = ['db/media', 'domains/documents'].map((dir) => path.join(SRC, dir) + path.sep)
const MAIL_FILES = FILES.filter(
  (file) => file.endsWith('.ts') && MAIL_DIRS.some((dir) => file.startsWith(dir))
)
const QUOTED_PREFIX = /(['"`])(?:(?!\1).)*?(?<![A-Za-z0-9_])(?:PO|SO)-/
const BARE_PREFIX = /(['"`])(?:PO|SO)\1/

test('no mail or document file spells a PO- or SO- prefix in a string', () => {
  assert.ok(MAIL_FILES.length > 0, 'the mail and document directories moved')
  assert.deepEqual(
    linesMatching((line) => QUOTED_PREFIX.test(line) || BARE_PREFIX.test(line), MAIL_FILES),
    []
  )
})

test('the prefix detector matches quoted, templated and numbered prefixes', () => {
  for (const line of [
    "const a = 'SO-'",
    'const b = `PO-${number}`',
    'const c = "SO-1042"',
    "const d = direction === 'sale' ? 'SO' : 'PO'",
  ]) {
    assert.ok(QUOTED_PREFIX.test(line) || BARE_PREFIX.test(line), `${line} was not matched`)
  }
  assert.equal(QUOTED_PREFIX.test('const e = MAP-1'), false)
})
