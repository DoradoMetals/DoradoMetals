import { test } from 'vitest'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

const SQL = path.resolve(import.meta.dirname, '..', 'sql')

const TOUCHES_SCANS = /\b(FROM|JOIN|UPDATE)\s+shipping\.tracking\b/gi

const clauseFrom = (text: string, at: number): string => {
  let depth = 0
  for (let i = at; i < text.length; i++) {
    const ch = text[i]
    if (ch === '(') depth += 1
    else if (ch === ')') {
      if (depth === 0) return text.slice(at, i)
      depth -= 1
    } else if (ch === ';' && depth === 0) return text.slice(at, i)
  }
  return text.slice(at)
}

const acrossLabels = (sql: string): string[] => {
  const text = sql.replace(/--.*$/gm, '')
  return [...text.matchAll(TOUCHES_SCANS)]
    .map((m) => clauseFrom(text, m.index!))
    .filter((clause) => !/\bWHERE\b[\s\S]*\bcancelled_label_id\b/i.test(clause))
}

test('the check reads the condition of each scan read, delete or update', () => {
  assert.equal(acrossLabels('DELETE FROM shipping.tracking WHERE shipment_id = $1').length, 1)
  assert.equal(
    acrossLabels(
      'SELECT id, cancelled_label_id FROM shipping.tracking WHERE shipment_id = $1 ORDER BY time'
    ).length,
    1
  )
  assert.equal(
    acrossLabels(
      `WITH gone AS (DELETE FROM shipping.tracking WHERE shipment_id = $1)
       INSERT INTO shipping.tracking (shipment_id, cancelled_label_id) SELECT $1, $2`
    ).length,
    1
  )
  assert.deepEqual(
    acrossLabels(
      `WITH gone AS (
         DELETE FROM shipping.tracking
          WHERE shipment_id = $1 AND cancelled_label_id IS NOT DISTINCT FROM $2
       )
       INSERT INTO shipping.tracking (shipment_id, cancelled_label_id) SELECT $1, $2`
    ),
    []
  )
})

test('each statement of the tracking repo that reads, deletes or updates scans holds them to one label in its WHERE', () => {
  const statements = readdirSync(SQL)
    .filter((name) => name.endsWith('.sql'))
    .map((name) => ({ name, across: acrossLabels(readFileSync(path.join(SQL, name), 'utf8')) }))

  assert.ok(statements.length > 0, 'the tracking repo has no statements to check')
  assert.deepEqual(
    statements.filter(({ across }) => across.length > 0).map(({ name }) => name),
    [],
    "a statement reads or writes a shipment's scans across its labels"
  )
})
