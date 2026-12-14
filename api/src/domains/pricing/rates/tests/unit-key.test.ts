import { test } from 'vitest'
import assert from 'node:assert/strict'
import * as rules from '#pricing/rates/rules.ts'

// The rate rules name a troy ounce by its unit key, "oz", and a band by a key
// that holds it. A key is not a label that a person reads, so it stays "oz"
// even where the label reads "toz".
test('a band key and a tier unit keep the oz unit key', () => {
  const [tier] = rules.tiers(
    ['troy_oz', 'troy ounce', 'oz'].map((unit, i) => ({
      id: `band-${i}`,
      metal_id: 'Gold',
      unit,
      min_qty: 5,
      max_qty: null,
      scrap_pct: 0.94,
      bullion_pct: 0.96,
    }))
  )
  assert.equal(tier!.unit, 'oz')
  assert.deepEqual(
    tier!.bands.map((band) => band.key),
    ['5-inf-oz'],
    'three spellings of one unit must land in one band'
  )
})

// On one band, the label a person reads says toz while the key keeps oz.
test('a troy-ounce band reads toz in its label and keeps oz in its key', () => {
  const [tier] = rules.tiers([
    {
      id: 'a',
      metal_id: 'Gold',
      unit: 'troy_oz',
      min_qty: 0,
      max_qty: 5,
      scrap_pct: 0.9,
      bullion_pct: 0.92,
    },
    {
      id: 'b',
      metal_id: 'Gold',
      unit: 'troy_oz',
      min_qty: 5,
      max_qty: null,
      scrap_pct: 0.94,
      bullion_pct: 0.96,
    },
  ])
  assert.equal(tier!.unit, 'oz')
  assert.deepEqual(
    tier!.bands.map((band) => [band.key, band.label]),
    [
      ['0-5-oz', '0–5 toz'],
      ['5-inf-oz', '5+ toz'],
    ]
  )
})
