import { describe, expect, it } from 'vitest'

import { formatFineOz, formatToz, formatWeight, unitSymbol } from '../_lib'
import { UNITS, formatOz } from '../_lib/createOrderView'
import { formatQuantity } from '../../pricing/spots/_lib/format'
import { rangeLabel } from '../../pricing/rates/_lib/format'
import { unitShort } from '../../pricing/rates/_lib/units'

describe('the troy ounce symbol is toz in every figure (ruling 173)', () => {
  it('a lot line reads three decimals and toz', () => {
    expect(formatToz(10.2321)).toBe('10.232 toz')
    expect(formatToz(null)).toBeUndefined()
  })

  it('fine content reads toz fine', () => {
    expect(formatFineOz('Gold', 6.18)).toBe('6.18 toz fine gold')
    expect(formatOz(0.2321)).toBe('0.232 toz fine')
  })

  it('pricing quantities and ranges read toz', () => {
    expect(formatQuantity(12.4)).toBe('12.4 toz')
    expect(rangeLabel(20, null)).toBe('20+ toz')
    expect(unitShort('troy_oz')).toBe('toz')
  })
})

// A weight printed with its unit. The stored unit stays 't oz'; the screen
// prints toz. The other units print as they are.
describe('a weight in troy ounces prints toz', () => {
  it('t oz reads toz', () => {
    expect(formatWeight(10, 't oz')).toBe('10 toz')
    expect(formatWeight(12.4, 't oz')).toBe('12.4 toz')
  })

  it('g, dwt and lb print as they did', () => {
    expect(formatWeight(139, 'g')).toBe('139.0 g')
    expect(formatWeight(2.5, 'dwt')).toBe('2.5 dwt')
    expect(formatWeight(2.5, 'lb')).toBe('2.5 lb')
    expect(formatWeight(null, 't oz')).toBeUndefined()
  })
})

// One function gives the symbol of a stored weight unit, and formatWeight uses it.
describe('the symbol of a stored weight unit', () => {
  it('the troy ounce, stored as t oz, has the symbol toz', () => {
    expect(unitSymbol('t oz')).toBe('toz')
  })

  it('g, dwt and lb come back as they are', () => {
    for (const unit of ['g', 'dwt', 'lb']) expect(unitSymbol(unit)).toBe(unit)
  })

  it('formatWeight ends in the symbol of the unit it was given', () => {
    for (const unit of ['t oz', 'g', 'dwt', 'lb']) {
      expect(formatWeight(10, unit)?.endsWith(` ${unitSymbol(unit)}`)).toBe(true)
    }
  })
})

describe('the troy ounce option keeps its stored value and its label', () => {
  it('Create Order lot units: value t oz, label Troy Oz', () => {
    expect(UNITS.find((unit) => unit.value === 't oz')).toEqual({ value: 't oz', label: 'Troy Oz' })
    expect(UNITS.filter((unit) => /oz/i.test(unit.value))).toHaveLength(1)
  })
})

describe('unit selects show the unit name the weight units lookup spells, value unchanged', () => {
  it('Create Order lot units', async () => {
    const { UNITS } = await import('../_lib/createOrderView')
    expect(UNITS).toEqual([
      { value: 'g', label: 'Grams' },
      { value: 't oz', label: 'Troy Oz' },
      { value: 'dwt', label: 'DWT' },
      { value: 'lb', label: 'LBs' },
    ])
  })

  it('Rates units', async () => {
    const { WEIGHT_UNITS } = await import('../../pricing/rates/_lib/units')
    expect(WEIGHT_UNITS.map(({ value, label }) => [value, label])).toEqual([
      ['troy_oz', 'Troy Oz'],
      ['g', 'Grams'],
      ['dwt', 'DWT'],
      ['lb', 'LBs'],
    ])
  })
})
