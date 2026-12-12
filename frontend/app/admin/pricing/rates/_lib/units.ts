export const WEIGHT_UNITS = [
  { value: 'troy_oz', label: 'Troy Oz', short: 'toz' },
  { value: 'g', label: 'Grams', short: 'g' },
  { value: 'dwt', label: 'DWT', short: 'dwt' },
  { value: 'lb', label: 'LBs', short: 'lb' },
]

export const DEFAULT_UNIT = 'g'

export const unitShort = (key: string): string =>
  WEIGHT_UNITS.find((unit) => unit.value === key)?.short ?? key
