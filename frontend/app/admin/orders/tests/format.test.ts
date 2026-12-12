import { describe, expect, it } from 'vitest'

import { formatFineOz, formatToz } from '../_lib'
import { formatOz } from '../_lib/createOrderView'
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
