import { test } from 'vitest'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const SQL = path.join(import.meta.dirname, '..', 'sql')

const READS = [
  'order_pricing',
  'purchase_quote',
  'order_preview',
  'lead_estimate',
  'lead_estimate_totals',
  'profit_breakdown',
]

const code = (file: string): string =>
  fs
    .readFileSync(path.join(SQL, file), 'utf8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')

const files = fs.readdirSync(SQL).filter((file) => file.endsWith('.sql'))
const mentions = (file: string) => /\bmax_qty\b/.test(code(file))
const COMPARES =
  /\bmax_qty\b\s*(<=|>=|<>|!=|<|>|=|\bIS\b|\bBETWEEN\b)|(<=|>=|<>|!=|<|>|=)\s*(\w+\.)?max_qty\b/i

test('a comparison against max_qty stands in one file of the pricing statements', () => {
  const comparing = files.filter((file) => mentions(file) && file !== 'rate_pay.sql')
  assert.equal(
    comparing.length,
    1,
    `max_qty is compared in ${comparing.length} files: ${comparing.join(', ')}`
  )
  assert.ok(
    !READS.includes(path.basename(comparing[0]!, '.sql')),
    `the picker stands in ${comparing[0]}, which is one of the six reads`
  )
})

test('none of the six price reads compares max_qty itself', () => {
  for (const read of READS) {
    assert.ok(!mentions(`${read}.sql`), `${read}.sql names max_qty instead of taking the picker`)
  }
})

test('the rate pay statement prints max_qty and compares nothing', () => {
  assert.ok(mentions('rate_pay.sql'), 'rate_pay.sql does not print max_qty')
  assert.ok(!COMPARES.test(code('rate_pay.sql')), 'rate_pay.sql compares max_qty')
})
