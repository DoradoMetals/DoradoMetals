import { test } from 'vitest'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

const SRC = path.resolve(import.meta.dirname, '..', '..', '..', '..')
const TEST_SUPPORT = path.join(SRC, 'shared', 'testing')

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'tests' && full !== TEST_SUPPORT) yield* sources(full)
    } else if (/\.(ts|sql)$/.test(entry.name)) {
      yield full
    }
  }
}

const statements = (file: string): string => {
  const text = readFileSync(file, 'utf8')
  return file.endsWith('.sql')
    ? text.replace(/--.*$/gm, '')
    : text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

const CLEARS_IN_SQL = /\btracking_number\s*=\s*NULL\b/i
const CLEARS_IN_PATCH = /\btracking_number['"]?\s*:\s*null\s*[,}\n]/
const WRITES_CANCELLED_LABEL = /\bINSERT\s+INTO\s+shipping\.cancelled_labels\b/i
const UPDATES_SHIPMENT = /\bUPDATE\s+shipping\.shipments\b/i

test('only the retire statement clears a tracking number: no other SQL and no patch under api/src sets it to NULL', () => {
  const files = [...sources(SRC)].map((file) => ({ file, text: statements(file) }))
  const retire = files.filter(
    ({ file, text }) =>
      file.endsWith('.sql') && WRITES_CANCELLED_LABEL.test(text) && UPDATES_SHIPMENT.test(text)
  )

  assert.deepEqual(
    files
      .filter((f) => !retire.includes(f))
      .filter(({ text }) => CLEARS_IN_SQL.test(text) || CLEARS_IN_PATCH.test(text))
      .map(({ file }) => path.relative(SRC, file)),
    [],
    'a statement other than the retire clears a tracking number'
  )
  assert.equal(
    retire.length,
    1,
    'there is not one statement that writes the cancelled label and clears the shipment'
  )
})
