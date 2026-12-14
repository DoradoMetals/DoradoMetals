import { test } from 'vitest'
import assert from 'node:assert/strict'
import { elemetalLines } from '#refining/settlement-parse/elemetal.ts'

// A refiner writes a troy ounce as "oz", "ozt" or "t oz" in its file. The
// parser reads all three and names the unit 't oz' for the lot. What a screen
// prints does not change what a refiner's file may say.
const SPELLINGS = ['oz', 'ozt', 't oz']

test('the Elemetal parser still reads oz, ozt and t oz, as a weight and as a printed fine weight', () => {
  for (const unit of SPELLINGS) {
    const printed = elemetalLines(
      `Elemetal Refining LLC ELM-90001 · 10.0 ${unit} · 50.0% 5.250 ${unit}`
    )
    assert.deepEqual(
      printed,
      [
        {
          line_reference: 'ELM-90001',
          unit: 't oz',
          metal_id: null,
          weight: 10,
          purity: 0.5,
          fine_oz: 5.25,
        },
      ],
      `a weight and a fine weight written "${unit}" were not read`
    )
    const weighed = elemetalLines(`Elemetal Refining LLC ELM-90002 · 10.0 ${unit} · 50.0%`)
    assert.equal(weighed[0]?.unit, 't oz', `a weight written "${unit}" lost its unit`)
    assert.equal(weighed[0]?.fine_oz, 5, `a weight written "${unit}" was not weighed`)
  }
})
