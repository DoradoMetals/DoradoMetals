import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import * as React from 'react'

import { AreaChart, BarChart, LineChart, Sparkline, type ChartDomain } from './Chart'

// Item 32: the y axis holds the whole line. The y domain is rounded outward to
// the tick step, so the lowest gridline (with its label) is at or below the
// lowest value of every series, the highest gridline is at or above the
// highest value, and every plotted point sits between the two outer gridlines.
// Everything is read from what the chart renders: the gridlines, the tick
// labels, the point circles and the line and bar paths.

// SVG coordinates are rounded to two decimals.
const PX = 0.011

type Grid = { value: number; y: number }
type Label = { value: number; text: string; y: number }

const keyValue = (el: Element) => Number(el.getAttribute('data-ts-key')!.split(':').pop())

function readAxis(container: Element) {
  const grid: Grid[] = [...container.querySelectorAll('[data-ts-key^="y-grid:"]')]
    .map((el) => ({ value: keyValue(el), y: Number(el.getAttribute('y1')) }))
    .sort((a, b) => a.value - b.value)
  const labels: Label[] = [...container.querySelectorAll('[data-ts-key^="y-tick-label:"]')]
    .map((el) => ({
      value: keyValue(el),
      text: el.textContent ?? '',
      y: Number(el.getAttribute('y')),
    }))
    .sort((a, b) => a.value - b.value)
  const low = grid[0]
  const high = grid[grid.length - 1]
  const step = grid.length > 1 ? (high.value - low.value) / (grid.length - 1) : 0
  return { grid, labels, low, high, step }
}

// The y of every vertex and control point on a path: line segments (M, L, C)
// and bars (M, H, V, A, Z).
function pathYs(d: string): number[] {
  const ys: number[] = []
  for (const [, cmd, args] of d.matchAll(/([MLCHVAZ])([^MLCHVAZ]*)/g)) {
    const n = (args.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? []).map(Number)
    if (cmd === 'V') ys.push(...n)
    else if (cmd === 'A') for (let i = 6; i < n.length; i += 7) ys.push(n[i])
    else if (cmd === 'M' || cmd === 'L' || cmd === 'C') {
      for (let i = 1; i < n.length; i += 2) ys.push(n[i])
    }
  }
  return ys
}

const circleYs = (container: Element, slot: number) =>
  [...container.querySelectorAll(`[data-ts-key="points-${slot}"] circle`)].map((c) =>
    Number(c.getAttribute('cy'))
  )

type Check = {
  // One array of values per series, in series order. Bars pass 0 as well: a bar
  // starts at zero.
  series: number[][]
  // The value-to-label formatter given to the chart, when it was given one.
  format?: (value: number) => string
  // Whether the chart shows y tick labels.
  labelled?: boolean
  // Whether the outer gridlines sit within one step of the extremes. A flat
  // series has one value, so its band is TanStack's to choose.
  tight?: boolean
  // Selector for the paths whose every y must stay inside the plot.
  paths?: string
}

function expectAxisHolds(container: Element, check: Check) {
  const { series, format, labelled = true, tight = true, paths = '.ts-chart__line path' } = check
  // A NaN or an infinity is not a value: it leaves a gap in the line and no
  // point, and it takes no part in the axis.
  const finite = series.map((values) => values.filter(Number.isFinite))
  const all = finite.flat()
  const min = Math.min(...all)
  const max = Math.max(...all)
  expect(container.innerHTML).not.toContain('NaN')
  const { grid, labels, low, high, step } = readAxis(container)
  const tol = step * 1e-6

  // A gridline at each end, evenly spaced.
  expect(grid.length).toBeGreaterThanOrEqual(2)
  for (let i = 1; i < grid.length; i++) {
    expect(Math.abs(grid[i].value - grid[i - 1].value - step)).toBeLessThanOrEqual(tol)
  }

  // The outer gridlines reach the extremes, and add no more than one step.
  expect(low.value).toBeLessThanOrEqual(min + tol)
  expect(high.value).toBeGreaterThanOrEqual(max - tol)
  if (tight) {
    expect(min - low.value).toBeLessThan(step - tol)
    expect(high.value - max).toBeLessThan(step - tol)
  }

  // Every plotted y sits between the outer gridlines (y grows downward, so the
  // lowest value is the largest y).
  const ys = [
    ...series.flatMap((_, slot) => circleYs(container, slot)),
    ...[...container.querySelectorAll(paths)].flatMap((p) => pathYs(p.getAttribute('d') ?? '')),
  ]
  expect(ys.length).toBeGreaterThan(0)
  for (const y of ys) {
    expect(y).toBeGreaterThanOrEqual(high.y - PX)
    expect(y).toBeLessThanOrEqual(low.y + PX)
  }

  // The gridlines are truthful: every point sits where its own value falls
  // between the outer gridlines.
  finite.forEach((values, slot) => {
    const cys = circleYs(container, slot)
    if (cys.length === 0) return
    expect(cys).toHaveLength(values.length)
    values.forEach((v, i) => {
      const expected = low.y + ((v - low.value) * (high.y - low.y)) / (high.value - low.value)
      expect(Math.abs(cys[i] - expected)).toBeLessThan(0.05)
    })
  })

  // A label on every gridline, at the gridline's own height, none repeated.
  if (!labelled) {
    expect(labels).toHaveLength(0)
    return
  }
  expect(labels.map((l) => l.value)).toEqual(grid.map((g) => g.value))
  labels.forEach((label, i) => {
    expect(Math.abs(label.y - grid[i].y)).toBeLessThan(PX)
    if (format) expect(label.text).toBe(format(label.value))
  })
  expect(new Set(labels.map((l) => l.text)).size).toBe(labels.length)
}

function line(
  series: number[][],
  props: Partial<React.ComponentProps<typeof LineChart>> = {}
): ReturnType<typeof render> {
  return render(
    <LineChart
      label="Spot"
      labels={series[0].map((_, i) => String(i))}
      series={series.map((data, i) => ({ label: `Series ${i}`, data }))}
      yAxis
      {...props}
    />
  )
}

const dollars = (v: number) => `$${v.toLocaleString('en-US', { maximumFractionDigits: 3 })}`
const cents = (v: number) => `$${v.toFixed(2)}`

// The gold 1Y chart on staging: 241 daily closes from 3,580 up to 4,130, back
// down to 3,580 and up to 4,130 again. The line ran above the 4,100 gridline
// and below the 3,600 one.
const GOLD_DAYS = 241
const gold = Array.from({ length: GOLD_DAYS }, (_, i) =>
  Math.round(3580 + 550 * (0.5 - 0.5 * Math.cos((2 * Math.PI * 1.5 * i) / (GOLD_DAYS - 1))))
)
const DAY = 86_400_000
const stamps = gold.map((_, i) => 1_765_000_000_000 + i * DAY)
const goldDomain: ChartDomain = {
  x: stamps,
  min: stamps[0],
  max: stamps[stamps.length - 1],
  format: (x) => new Date(x).toISOString().slice(0, 7),
}

describe('the y axis holds the whole line (item 32)', () => {
  it('the gold 1Y chart: the axis reaches a tick at or below 3,580 and at or above 4,130', () => {
    expect(Math.min(...gold)).toBe(3580)
    expect(Math.max(...gold)).toBe(4130)
    const { container } = line([gold], { domain: goldDomain, yFormat: dollars })
    const { low, high } = readAxis(container)
    expect(low.value).toBeLessThanOrEqual(3580)
    expect(high.value).toBeGreaterThanOrEqual(4130)
    expectAxisHolds(container, { series: [gold], format: dollars })
  })

  it('the gold chart with a point on every day holds too', () => {
    const { container } = line([gold], { domain: goldDomain, yFormat: dollars, points: true })
    expectAxisHolds(container, { series: [gold], format: dollars })
  })

  describe('a value exactly on a tick', () => {
    it('on both ends adds no empty band', () => {
      const { container } = line([[3600, 3800, 4100]])
      const { low, high } = readAxis(container)
      expect(low.value).toBe(3600)
      expect(high.value).toBe(4100)
      expectAxisHolds(container, { series: [[3600, 3800, 4100]] })
    })

    it('at the bottom only: the bottom gridline is that value, the top rounds up', () => {
      const { container } = line([[3600, 3800, 4130]])
      const { low, high } = readAxis(container)
      expect(low.value).toBe(3600)
      expect(high.value).toBeGreaterThanOrEqual(4130)
      expectAxisHolds(container, { series: [[3600, 3800, 4130]] })
    })

    it('at the top only: the top gridline is that value, the bottom rounds down', () => {
      const { container } = line([[3580, 3800, 4100]])
      const { low, high } = readAxis(container)
      expect(high.value).toBe(4100)
      expect(low.value).toBeLessThanOrEqual(3580)
      expectAxisHolds(container, { series: [[3580, 3800, 4100]] })
    })
  })

  describe('a flat series and one point', () => {
    const flat: [string, number[]][] = [
      ['a flat line', [50, 50, 50]],
      ['a flat line of gold', [4000, 4000, 4000, 4000]],
      ['a flat negative line', [-5, -5]],
      ['one point', [42]],
      ['one point of gold', [4000]],
    ]
    it.each(flat)('%s gets a non-zero band round it with distinct labels', (_name, data) => {
      const { container } = line([data])
      const { low, high } = readAxis(container)
      const value = data[0]
      expect(high.value).toBeGreaterThan(low.value)
      expect(low.value).toBeLessThanOrEqual(value)
      expect(high.value).toBeGreaterThanOrEqual(value)
      // A band round the value, not an axis stretched out from zero.
      expect(high.value - low.value).toBeLessThanOrEqual(Math.abs(value) * 0.5)
      expectAxisHolds(container, { series: [data], tight: false })
    })

    it('a flat line of zeros gets a band above zero, with distinct labels', () => {
      const { container } = line([[0, 0, 0]])
      const { low, high } = readAxis(container)
      expect(low.value).toBeLessThanOrEqual(0)
      expect(high.value).toBeGreaterThan(0)
      expectAxisHolds(container, { series: [[0, 0, 0]], tight: false })
    })

    it('its labels stay distinct after the chart formats them', () => {
      const { container } = line([[4000, 4000, 4000]], { yFormat: cents })
      expectAxisHolds(container, { series: [[4000, 4000, 4000]], format: cents, tight: false })
    })
  })

  describe('negative values', () => {
    it.each([
      ['all negative', [-12.5, -3, -7]],
      ['across zero', [-3, 4, 9.5]],
    ])('%s: the axis reaches below the lowest and above the highest', (_name, data) => {
      const { container } = line([data])
      expectAxisHolds(container, { series: [data] })
    })
  })

  describe('a very small range', () => {
    it.each([
      ['on its ticks', [31.02, 31.05, 31.07]],
      ['off its ticks', [31.0213, 31.0419, 31.0688]],
    ])('%s: the labels stay distinct', (_name, data) => {
      const plain = line([data])
      expectAxisHolds(plain.container, { series: [data] })
      const formatted = line([data], { yFormat: cents })
      expectAxisHolds(formatted.container, { series: [data], format: cents })
    })
  })

  describe('two series', () => {
    const cases: [string, number[][]][] = [
      [
        'the second holds both extremes',
        [
          [10, 11, 12],
          [5, 11, 20],
        ],
      ],
      [
        'the first holds both extremes',
        [
          [5, 11, 20],
          [10, 11, 12],
        ],
      ],
      [
        'one holds the low and the other the high',
        [
          [3580, 3700, 3800],
          [3900, 4000, 4130],
        ],
      ],
    ]
    it.each(cases)('%s', (_name, data) => {
      const { container } = line(data)
      const { low, high } = readAxis(container)
      expect(low.value).toBeLessThanOrEqual(Math.min(...data.flat()))
      expect(high.value).toBeGreaterThanOrEqual(Math.max(...data.flat()))
      expectAxisHolds(container, { series: data })
    })
  })

  describe('the existing tick step', () => {
    // TanStack's own ticks: a round step (1, 2 or 5 times a power of ten), and
    // a handful of gridlines, not a band added at each end.
    it.each([
      ['gold 1Y', gold],
      ['a small range', [31.0213, 31.0419, 31.0688]],
      ['negative values', [-12.5, -3, -7]],
    ])('%s keeps a round step and a readable count', (_name, data) => {
      const { container } = line([data])
      const { grid, step } = readAxis(container)
      const mantissa = step / 10 ** Math.floor(Math.log10(step) + 1e-9)
      expect([1, 2, 5].some((m) => Math.abs(mantissa - m) < 1e-6)).toBe(true)
      expect(grid.length).toBeGreaterThanOrEqual(3)
      expect(grid.length).toBeLessThanOrEqual(12)
    })

    it('a range change moves the axis with the line: 1Y, then the last month', () => {
      const { container, rerender } = line([gold])
      expectAxisHolds(container, { series: [gold] })
      const month = gold.slice(-30)
      rerender(
        <LineChart
          label="Spot"
          labels={month.map((_, i) => String(i))}
          series={[{ label: 'Series 0', data: month }]}
          yAxis
        />
      )
      expectAxisHolds(container, { series: [month] })
    })
  })

  describe('every chart, not only the labelled line', () => {
    it('a line with no y axis still draws its gridlines round the whole line', () => {
      const data = [3580, 4130, 3900]
      const { container } = line([data], { yAxis: false })
      expectAxisHolds(container, { series: [data], labelled: false })
    })

    it('an area chart holds its line', () => {
      const data = [3580, 4130, 3900]
      const { container } = render(
        <AreaChart label="Spot" labels={['a', 'b', 'c']} series={[{ label: 'Gold', data }]} />
      )
      expectAxisHolds(container, { series: [data], labelled: false })
    })

    it.each([
      ['positive bars', [13, 29, 25]],
      ['bars below and above zero', [-3, 9, 5]],
    ])('%s: the axis holds every bar and the zero line', (_name, data) => {
      const { container } = render(
        <BarChart label="Volume" labels={['a', 'b', 'c']} series={[{ label: 'Vol', data }]} yAxis />
      )
      expectAxisHolds(container, {
        series: [[0, ...data]],
        paths: '[data-ts-key="marks"] path',
      })
      // Bars still start at zero: no gridline below it when none is needed.
      if (Math.min(...data) >= 0) expect(readAxis(container).low.value).toBe(0)
    })

    // A sparkline has no axis, so nothing rounds its domain outward: the lowest
    // value sits on the bottom edge of the plot and the highest on the top edge,
    // whether or not the values fall on round ticks.
    it.each([
      ['on round ticks', [1, 4, 2]],
      ['off round ticks', [31.0213, 31.0419, 30.9688, 31.3]],
    ])('a sparkline has no axis: its line still runs edge to edge, %s', (_name, data) => {
      const { container } = render(<Sparkline data={data} label="Trend" />)
      const svg = container.querySelector('svg[role="img"]')!
      const height = Number(svg.getAttribute('viewBox')!.split(' ')[3])
      const ys = pathYs(container.querySelector('.ts-chart__line path')!.getAttribute('d')!)
      expect(Math.min(...ys)).toBeCloseTo(1, 1)
      expect(Math.max(...ys)).toBeCloseTo(height - 1, 1)
    })
  })
})

// The area fill ends at the bottom of the y domain, which is the lowest
// gridline. A fill that stops above the axis, or runs below it, is wrong.
function areaFillBottom(container: Element): number {
  const fills = [...container.querySelectorAll('.ts-chart__area path')]
  expect(fills.length).toBeGreaterThan(0)
  return Math.max(...fills.flatMap((p) => pathYs(p.getAttribute('d') ?? '')))
}

function expectFillReachesLowestGridline(container: Element) {
  const { low } = readAxis(container)
  const bottom = areaFillBottom(container)
  expect(bottom).toBeLessThanOrEqual(low.y + PX)
  expect(Math.abs(bottom - low.y)).toBeLessThanOrEqual(0.5)
}

function area(data: number[]): ReturnType<typeof render> {
  return render(
    <AreaChart
      label="Spot"
      labels={data.map((_, i) => String(i))}
      series={[{ label: 'Gold', data }]}
    />
  )
}

// TanStack measures the chart host and picks its y tick count from the plot
// height (two ticks on a short plot, seven on a tall one), so the axis rule
// must hold at every height, not only at the 320 px a bare jsdom gives.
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

describe('the area fill reaches the lowest gridline', () => {
  it('off the ticks (the gold 1Y shape): the fill ends on the lowest gridline, not on the lowest value', () => {
    const { container } = area(gold)
    expectFillReachesLowestGridline(container)
    expect(readAxis(container).low.value).toBeLessThan(Math.min(...gold))
    expectAxisHolds(container, { series: [gold], labelled: false })
  })

  it('with negative values: the fill ends on the lowest gridline', () => {
    const data = [-12.5, -3, -7]
    const { container } = area(data)
    expectFillReachesLowestGridline(container)
    expect(readAxis(container).low.value).toBeLessThan(-12.5)
    expectAxisHolds(container, { series: [data], labelled: false })
  })

  it('a flat series: the fill runs from the line down to the lowest gridline', () => {
    const { container } = area([50, 50, 50])
    expectFillReachesLowestGridline(container)
    expect(readAxis(container).low.value).toBeLessThan(50)
  })

  it('when the lowest value sits on a tick the fill bottom is still the lowest gridline', () => {
    const data = [3600, 4100, 3800]
    const { container } = area(data)
    expectFillReachesLowestGridline(container)
    expect(readAxis(container).low.value).toBe(3600)
    expectAxisHolds(container, { series: [data], labelled: false })
  })

  it.each([200, 280, 480, 720])(
    'at a plot %i px tall: the axis holds the line and the fill reaches it',
    (height) => {
      atHeight(height, () => {
        const { container, unmount } = area(gold)
        const { grid } = readAxis(container)
        expect(grid.length).toBeGreaterThanOrEqual(2)
        expectFillReachesLowestGridline(container)
        expectAxisHolds(container, { series: [gold], labelled: false })
        unmount()
        const labelled = line([gold], { domain: goldDomain, yFormat: dollars })
        expectAxisHolds(labelled.container, { series: [gold], format: dollars })
        labelled.unmount()
      })
    }
  )
})

// A value that is not finite is a gap, not an axis: the line breaks there, the
// gridlines follow the finite values only, and the chart still renders.
describe('values that are not finite', () => {
  type Kind = 'line' | 'area'
  const kinds: Kind[] = ['line', 'area']

  function chart(kind: Kind, series: number[][]) {
    const props = {
      label: 'Spot',
      labels: series[0].map((_, i) => String(i)),
      series: series.map((data, i) => ({ label: `Series ${i}`, data })),
    }
    return render(kind === 'line' ? <LineChart {...props} yAxis /> : <AreaChart {...props} />)
  }

  function expectHolds(kind: Kind, container: Element, series: number[][], tight = true) {
    expectAxisHolds(container, { series, labelled: kind === 'line', tight })
    if (kind === 'area') expectFillReachesLowestGridline(container)
  }

  describe.each(kinds)('%s chart', (kind) => {
    it.each([
      ['a NaN in the middle', [3600, NaN, 3800, 3900]],
      ['an Infinity', [3600, Infinity, 3800, 3900]],
      ['a -Infinity', [3600, -Infinity, 3800, 3900]],
      ['a NaN at each end', [NaN, 3700, 3800, 3900, NaN]],
    ])('%s: it renders, and the axis follows the finite values', (_name, data) => {
      const { container } = chart(kind, [data])
      expect(container.querySelector('svg[role="img"]')).toBeTruthy()
      const finite = data.filter(Number.isFinite)
      const { low, high } = readAxis(container)
      expect(low.value).toBeLessThanOrEqual(Math.min(...finite))
      expect(high.value).toBeGreaterThanOrEqual(Math.max(...finite))
      expectHolds(kind, container, [data])
    })

    it('one finite value among gaps gets a band round it, like a flat line', () => {
      const data = [NaN, 3700, NaN]
      const { container } = chart(kind, [data])
      const { low, high } = readAxis(container)
      expect(low.value).toBeLessThan(3700)
      expect(high.value).toBeGreaterThan(3700)
      expectHolds(kind, container, [data], false)
    })

    it('two series, one of them all NaN: the axis follows the other', () => {
      const data = [
        [3600, 3700, 3900],
        [NaN, NaN, NaN],
      ]
      const { container } = chart(kind, data)
      const { low, high } = readAxis(container)
      expect(low.value).toBeLessThanOrEqual(3600)
      expect(high.value).toBeGreaterThanOrEqual(3900)
      expect(circleYs(container, 1)).toHaveLength(0)
      expectHolds(kind, container, data)
    })

    // What the chart drew before the axis was rounded: no throw, nothing
    // plotted, and the 0 to 1 band TanStack gives an axis with no values.
    it.each([
      ['every value NaN', [NaN, NaN, NaN]],
      ['every value infinite', [Infinity, -Infinity]],
    ])('%s: it renders an empty plot on a 0 to 1 axis', (_name, data) => {
      const { container } = chart(kind, [data])
      expect(container.querySelector('svg[role="img"]')).toBeTruthy()
      expect(container.innerHTML).not.toContain('NaN')
      expect(circleYs(container, 0)).toHaveLength(0)
      expect(container.querySelectorAll('.ts-chart__line path')).toHaveLength(0)
      expect(container.querySelectorAll('.ts-chart__area path')).toHaveLength(0)
      const { grid, low, high } = readAxis(container)
      expect(grid.length).toBeGreaterThanOrEqual(2)
      expect(low.value).toBe(0)
      expect(high.value).toBe(1)
    })
  })
})
