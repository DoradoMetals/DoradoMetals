import { describe, expect, test, vi } from 'vitest'
import { render } from '@testing-library/react'
import type { SpotCandleRange, SpotCandleSpan } from '@dorado/contracts'

import { HistoryChart } from '../[metal]/_components'
import { axisMoney, rangeWindow } from '../_lib'

// Item 73: the y labels of the History chart are never repeated. The fraction
// digits follow the span of the closes: whole dollars from a span of 5, cents
// from 5 cents, then three digits, then four (silver on a 1D range spans about
// 33 cents, so whole dollars would read "$31" on every gridline). The rule is
// about the labels the chart draws, so the chart tests read the rendered labels
// and gridlines, whatever the tick count the chart height gives; `axisMoney`
// has its own unit tests for the digits.

const HOUR = 3_600_000
const DAY = 24 * HOUR

const whole = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
})
const cents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

// A rise to the top, a fall to the bottom and a rise to the top again, so the
// lowest and the highest value sit mid-chart and off the round ticks.
function shape(low: number, high: number, count: number, digits = 2): number[] {
  const unit = 10 ** digits
  return Array.from({ length: count }, (_, i) => {
    const wave = 0.5 - 0.5 * Math.cos((2 * Math.PI * 1.5 * i) / (count - 1))
    return Math.round((low + (high - low) * wave) * unit) / unit
  })
}

function mount(closes: number[], range: SpotCandleRange, pitch: number) {
  const start = Date.parse('2026-01-01T14:30:00Z')
  const buckets = closes.map((_, i) => new Date(start + i * pitch).toISOString())
  const span: SpotCandleSpan = {
    range,
    has_data: true,
    first_at: buckets[0],
    last_at: buckets[buckets.length - 1],
  }
  return render(
    <HistoryChart
      metalId="Silver"
      range={range}
      ranges={[span]}
      closes={closes}
      domain={rangeWindow(range, span, buckets)}
      onRangeChange={() => {}}
    />
  )
}

// What the chart gets while a range loads: the span is known, no closes yet.
function mountEmpty(range: SpotCandleRange) {
  const span: SpotCandleSpan = {
    range,
    has_data: true,
    first_at: '2026-01-01T14:30:00Z',
    last_at: '2026-01-02T14:30:00Z',
  }
  return render(
    <HistoryChart
      metalId="Silver"
      range={range}
      ranges={[span]}
      closes={[]}
      domain={rangeWindow(range, span, [])}
      onRangeChange={() => {}}
    />
  )
}

type YLabel = { value: number; text: string }

function yLabels(container: Element): YLabel[] {
  return [...container.querySelectorAll('[data-ts-key^="y-tick-label:"]')]
    .map((el) => ({
      value: Number(el.getAttribute('data-ts-key')!.split(':').pop()),
      text: el.textContent ?? '',
    }))
    .sort((a, b) => a.value - b.value)
}

function expectDistinct(labels: YLabel[]) {
  expect(labels.length).toBeGreaterThanOrEqual(3)
  const texts = labels.map((l) => l.text)
  expect(new Set(texts).size, `repeated y labels: ${texts.join(' ')}`).toBe(texts.length)
}

const DOLLARS_AND_CENTS = /^\$\d{1,3}(,\d{3})*\.\d{2}$/
const WHOLE_DOLLARS = /^\$\d{1,3}(,\d{3})*$/

function expectCents(labels: YLabel[]) {
  expectDistinct(labels)
  for (const label of labels) {
    expect(label.text).toMatch(DOLLARS_AND_CENTS)
    expect(label.text).toBe(cents.format(label.value))
  }
}

// TanStack picks the y tick count from the plot height, so the same data draws
// two gridlines on a short plot and seven on a tall one.
function atHeight(height: number, run: () => void) {
  const rect = {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 640,
    bottom: height,
    width: 640,
    height,
    toJSON: () => ({}),
  } as DOMRect
  const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect)
  try {
    run()
  } finally {
    spy.mockRestore()
  }
}

const silver1D = shape(31.02, 31.35, 25)
const mid = shape(30.2, 33.1, 25)
const gold1Y = shape(3580, 4130, 241)

describe('the History chart y labels', () => {
  test('silver on a 1D range (31.02 to 31.35): every label is distinct, in dollars and cents', () => {
    expect(Math.min(...silver1D)).toBe(31.02)
    expect(Math.max(...silver1D)).toBe(31.35)
    const { container } = mount(silver1D, '1D', HOUR)
    expectCents(yLabels(container))
  })

  test('a range of about three dollars (30.2 to 33.1): every label is distinct', () => {
    expect(Math.min(...mid)).toBe(30.2)
    expect(Math.max(...mid)).toBe(33.1)
    const { container } = mount(mid, '1D', HOUR)
    const labels = yLabels(container)
    expectDistinct(labels)
    for (const label of labels) expect(label.text).toMatch(/^\$\d+(\.\d{2})?$/)
  })

  test('gold on a 1Y range (3,580 to 4,130) stays whole dollars with the thousands separator', () => {
    expect(Math.min(...gold1Y)).toBe(3580)
    expect(Math.max(...gold1Y)).toBe(4130)
    const { container } = mount(gold1Y, '1Y', DAY)
    const labels = yLabels(container)
    expectDistinct(labels)
    for (const label of labels) {
      expect(label.text).toMatch(WHOLE_DOLLARS)
      expect(label.text).toBe(whole.format(label.value))
    }
    expect(labels.find((l) => l.value === 3600)?.text).toBe('$3,600')
  })

  describe.each([200, 320, 480])('on a plot %i px tall', (height) => {
    test('silver 1D: every label is distinct, in dollars and cents', () => {
      atHeight(height, () => {
        const { container } = mount(silver1D, '1D', HOUR)
        expectCents(yLabels(container))
      })
    })

    test('about three dollars: every label is distinct', () => {
      atHeight(height, () => {
        const { container } = mount(mid, '1D', HOUR)
        expectDistinct(yLabels(container))
      })
    })

    test('gold 1Y: whole dollars, none repeated', () => {
      atHeight(height, () => {
        const { container } = mount(gold1Y, '1Y', DAY)
        const labels = yLabels(container)
        expect(labels.length).toBeGreaterThanOrEqual(2)
        expect(new Set(labels.map((l) => l.text)).size).toBe(labels.length)
        for (const label of labels) expect(label.text).toBe(whole.format(label.value))
      })
    })
  })
})

// Where whole dollars stop repeating depends on the tick count, which depends
// on the plot height: no span near the switch, at no height, repeats a label.
describe.each([4.5, 4.9, 5, 5.1, 7, 12])('a range of $%s on the History chart', (spread) => {
  test.each([200, 320, 480, 720])('on a plot %i px tall: no label repeats', (height) => {
    atHeight(height, () => {
      const { container } = mount(shape(30, 30 + spread, 25), '1D', HOUR)
      const labels = yLabels(container)
      const texts = labels.map((l) => l.text)
      expect(labels.length).toBeGreaterThanOrEqual(2)
      expect(new Set(texts).size, `repeated y labels: ${texts.join(' ')}`).toBe(texts.length)
    })
  })
})

// The plot heights that give 2 to 7 y ticks.
const TICK_HEIGHTS = [160, 200, 240, 280, 320, 400, 480, 720]

describe('the History chart y labels, edge cases', () => {
  test('while a range loads (no closes) the labels are distinct dollars and cents, $0.00 to $1.00', () => {
    const { container } = mountEmpty('1D')
    const labels = yLabels(container)
    expectDistinct(labels)
    for (const label of labels) expect(label.text).toMatch(DOLLARS_AND_CENTS)
    expect(labels[0].text).toBe('$0.00')
    expect(labels[labels.length - 1].text).toBe('$1.00')
  })

  test.each(TICK_HEIGHTS)('no closes, on a plot %i px tall: the labels are distinct', (height) => {
    atHeight(height, () => {
      const { container } = mountEmpty('1D')
      const labels = yLabels(container)
      expect(labels.length).toBeGreaterThanOrEqual(2)
      const texts = labels.map((l) => l.text)
      expect(new Set(texts).size, `repeated y labels: ${texts.join(' ')}`).toBe(texts.length)
      for (const label of labels) expect(label.text).toMatch(DOLLARS_AND_CENTS)
    })
  })

  // A span under five cents: cents alone repeat, because 7 ticks over 3 cents
  // fall half a cent apart.
  describe.each([
    ['one cent', 31.02, 31.03, 2],
    ['two cents', 31.02, 31.04, 2],
    ['three cents', 31.02, 31.05, 2],
    ['four cents', 31.02, 31.06, 2],
    ['four cents, its float span just over 0.04 (20.08 to 20.12)', 20.08, 20.12, 2],
    ['under half a cent (31.020 to 31.022)', 31.02, 31.022, 4],
    ['four tenths of a cent (31.020 to 31.024)', 31.02, 31.024, 4],
  ])('a range of %s', (_name, low, high, digits) => {
    test.each(TICK_HEIGHTS)('on a plot %i px tall: no label repeats', (height) => {
      atHeight(height, () => {
        const closes = shape(low, high, 25, digits)
        expect(Math.min(...closes)).toBe(low)
        expect(Math.max(...closes)).toBe(high)
        const { container } = mount(closes, '1D', HOUR)
        const labels = yLabels(container)
        const texts = labels.map((l) => l.text)
        expect(labels.length).toBeGreaterThanOrEqual(2)
        expect(new Set(texts).size, `repeated y labels: ${texts.join(' ')}`).toBe(texts.length)
        for (const label of labels) expect(label.text).toMatch(/^\$\d{1,3}(,\d{3})*\.\d+$/)
      })
    })
  })

  // A span of 27.5 dollars is far above the 5 dollar line: whole dollars, whatever
  // the tick count. This also stops the line from drifting up to 50.
  describe('gold on a 1D range (4,101.40 to 4,128.90)', () => {
    const closes = shape(4101.4, 4128.9, 25)

    test.each([
      ['the default plot', 0],
      ...TICK_HEIGHTS.map((h): [string, number] => [`a plot ${h} px tall`, h]),
    ])('on %s: whole dollars, no decimal point', (_name, height) => {
      expect(Math.min(...closes)).toBe(4101.4)
      expect(Math.max(...closes)).toBe(4128.9)
      const run = () => {
        const { container } = mount(closes, '1D', HOUR)
        const labels = yLabels(container)
        const texts = labels.map((l) => l.text)
        expect(labels.length).toBeGreaterThanOrEqual(2)
        expect(new Set(texts).size, `repeated y labels: ${texts.join(' ')}`).toBe(texts.length)
        for (const label of labels) {
          expect(label.text).toMatch(WHOLE_DOLLARS)
          expect(label.text).not.toContain('.')
        }
      }
      // 0 stands for the height a bare jsdom gives.
      if (height === 0) run()
      else atHeight(height, run)
    })
  })

  test.each([
    ['a flat line', Array.from({ length: 25 }, () => 31.25)],
    ['one close', [31.25]],
  ])('%s: the labels are distinct dollars and cents', (_name, closes) => {
    const { container } = mount(closes, '1D', HOUR)
    const labels = yLabels(container)
    expectDistinct(labels)
    for (const label of labels) {
      expect(label.text).toMatch(DOLLARS_AND_CENTS)
      expect(label.text).toBe(cents.format(label.value))
    }
  })

  test.each(TICK_HEIGHTS)('a flat line, on a plot %i px tall: no label repeats', (height) => {
    atHeight(height, () => {
      const { container } = mount(
        Array.from({ length: 25 }, () => 31.25),
        '1D',
        HOUR
      )
      const texts = yLabels(container).map((l) => l.text)
      expect(texts.length).toBeGreaterThanOrEqual(2)
      expect(new Set(texts).size, `repeated y labels: ${texts.join(' ')}`).toBe(texts.length)
    })
  })
})

// `axisMoney` picks the fraction digits from the span of the closes, so that no
// label repeats: TanStack asks for at most 7 y ticks (the chart can draw up to 11
// gridlines). Each case below sits clear of its boundary in binary floating
// point: 0.05 and 0.005 are not exact, so the closes are chosen with a span
// safely on one side (0.06 against 0.04, 0.006 against 0.004), and the span 5 is
// exact (30 and 35). Two 4 cent cases pin the 0.05 boundary from below with the
// float spans on either side of 0.04 (31.00 to 31.04 falls just under it, 20.08
// to 20.12 just over), so a boundary moved down to 0.04 is caught; 35.5 against
// 30 does the same for a boundary moved up from 5.
describe('axisMoney fraction digits', () => {
  const digitsOf = (closes: number[], value: number) => {
    const text = axisMoney(closes)(value)
    return text.includes('.') ? text.split('.')[1].length : 0
  }

  const cases: [string, number[], number][] = [
    ['a span of 6 dollars', [30, 36], 0],
    ['a span of 50 dollars', [4000, 4050], 0],
    ['gold on a 1D range, a span of 27.5', [4101.4, 4128.9], 0],
    ['a span of 5.5 dollars, above the 5 dollar boundary', [30, 35.5], 0],
    ['a span of 4 dollars', [30, 34], 2],
    ['a span of 33 cents', [31.02, 31.35], 2],
    ['a span of 6 cents, above the 5 cent boundary', [31.0, 31.06], 2],
    ['a span of 4 cents, below the 5 cent boundary', [31.0, 31.04], 3],
    ['a span of 4 cents, its float span just over 0.04 (20.08 to 20.12)', [20.08, 20.12], 3],
    ['a span of 6 tenths of a cent, above the half cent boundary', [31.0, 31.006], 3],
    ['a span of 4 tenths of a cent, below the half cent boundary', [31.0, 31.004], 4],
    ['a span of 2 thousandths of a dollar', [31.02, 31.022], 4],
  ]
  test.each(cases)('%s', (_name, closes, digits) => {
    expect(digitsOf(closes, 31.0123456)).toBe(digits)
  })

  test.each([
    ['a flat line', [31.25, 31.25, 31.25]],
    ['one close', [31.25]],
    ['no closes', []],
  ])('%s: two fraction digits', (_name, closes) => {
    expect(digitsOf(closes, 31.25)).toBe(2)
    expect(axisMoney(closes)(0.2)).toBe('$0.20')
  })

  test('the digits read as dollars: sign, thousands separator and rounding', () => {
    expect(axisMoney([4000, 4300])(4100)).toBe('$4,100')
    expect(axisMoney([4000, 4300])(4100.6)).toBe('$4,101')
    expect(axisMoney([31.0, 31.4])(31.255)).toBe('$31.26')
  })

  // At the boundary span of 5 the chart draws a step of 1 (30 to 35): either
  // precision tells those rungs apart, so only distinctness is pinned, not which.
  test('a span of exactly 5 dollars: its gridlines are told apart', () => {
    const format = axisMoney([30, 35])
    const texts = [30, 31, 32, 33, 34, 35].map(format)
    expect(new Set(texts).size).toBe(texts.length)
  })

  test.each([
    ['5 dollars or more', [30, 40]],
    ['under 5 dollars', [30, 33]],
    ['5 cents or more', [31.0, 31.1]],
    ['under 5 cents', [31.0, 31.04]],
    ['half a cent or more', [31.0, 31.008]],
    ['under half a cent', [31.0, 31.003]],
  ])('%s: the gridlines at the finest step read distinct', (_name, [low, high]) => {
    const format = axisMoney([low, high])
    // TanStack asks for 7 ticks, so the finest tick step is d3's round step for
    // span / 7: 1, 2 or 5 times a power of ten (d3-array's tickIncrement rounding,
    // reproduced here). The labels must tell those rungs apart.
    const rounded = (span: number) => {
      const power = 10 ** Math.floor(Math.log10(span / 7))
      const error = span / 7 / power
      return (
        power *
        (error >= Math.sqrt(50) ? 10 : error >= Math.sqrt(10) ? 5 : error >= Math.sqrt(2) ? 2 : 1)
      )
    }
    const step = rounded(high - low)
    const first = Math.floor(low / step) * step
    const texts = Array.from({ length: 8 }, (_, i) => format(first + i * step))
    expect(new Set(texts).size).toBe(texts.length)
  })
})
