import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { formatToz } from '../../_lib'
import { formatOunces } from '../_lib'

// A troy-ounce figure has one spelling. The refiner screens print "{n} toz", and
// print it the same way as the orders screens do.
describe('the refiner formatter prints a troy ounce as toz', () => {
  it('formatOunces reads three decimals and toz', () => {
    expect(formatOunces(4.5)).toBe('4.500 toz')
    expect(formatOunces(0.003)).toBe('0.003 toz')
    expect(formatOunces(1234.5678)).toBe('1,234.568 toz')
  })

  it('a missing figure reads a dash, not a unit', () => {
    expect(formatOunces(null)).toBe('—')
    expect(formatOunces(undefined)).toBe('—')
  })

  it.each([0, 1, 0.5, 1234.5678, -2.5])(
    'the refiner formatter and formatToz print the same string for %s',
    (value) => {
      expect(formatOunces(value)).toBe(formatToz(value))
    }
  )
})

// A component never builds the unit by hand: it calls a formatter. The scan
// looks for a number placeholder followed by the unit, as in `${n} oz`, and for
// a string that starts with the unit. A label such as "Estimated fine toz" has
// no placeholder in front of the unit, so the scan does not count it.
const COMPONENTS = ['RefinerSettlement', 'MatchLinesDrawer', 'RefinerCharges', 'RefinerTotals']

const unitAfterPlaceholder = /\$\{[^}]*\}\s*t?oz\b/
const unitAsOwnString = /['"`]\s*t?oz\b/

describe('no refiner component builds the troy-ounce unit by hand', () => {
  it.each(COMPONENTS)('%s holds no number-plus-unit template', (name) => {
    const source = readFileSync(
      path.join(import.meta.dirname, '..', '_components', `${name}.tsx`),
      'utf8'
    )
    expect(source).not.toMatch(unitAfterPlaceholder)
    expect(source).not.toMatch(unitAsOwnString)
  })

  it('the scan itself still finds a hand-built unit', () => {
    expect('`${fineOz.format(oz)} oz ${metal}`').toMatch(unitAfterPlaceholder)
    expect('`${fineOz.format(oz)} toz`').toMatch(unitAfterPlaceholder)
    expect("{ label: ' oz est.' }").toMatch(unitAsOwnString)
    expect('label="Estimated fine toz"').not.toMatch(unitAfterPlaceholder)
    expect('label="Estimated fine toz"').not.toMatch(unitAsOwnString)
  })
})
