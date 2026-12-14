import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'

import {
  AreaChart,
  axisScales,
  BarChart,
  DonutChart,
  LineChart,
  Sparkline,
  xTickValues,
  type ChartDomain,
} from './Chart'
import { setup } from '../test/render'
import { expectNoAxeViolations } from '../test/axe'

const labels = ['Mon', 'Tue', 'Wed']
const series = [
  { label: 'Gold', data: [10, -2, 0] },
  { label: 'Silver', data: [1, 2, 3] },
]
const domain: ChartDomain = { x: [0, 5, 10], min: 0, max: 10, format: (v) => `${v}h` }

describe('Chart state matrix', () => {
  it.each([
    ['line', <LineChart key="l" label="Spot" labels={labels} series={series} />],
    [
      'line with title, axis, points and domain',
      <LineChart
        key="d"
        label="Spot"
        title="Spot"
        labels={labels}
        series={series}
        yAxis
        yFormat={(v) => `$${v}`}
        domain={domain}
        points
      />,
    ],
    ['area', <AreaChart key="a" label="Spot" labels={labels} series={series} />],
    ['bar', <BarChart key="b" label="Volume" labels={labels} series={series} />],
    ['donut', <DonutChart key="n" label="Mix" labels={labels} data={[50, 30, 0]} />],
    ['sparkline', <Sparkline key="s" label="Trend" data={[1, 3, 2]} />],
    [
      'sparkline with domain',
      <Sparkline key="sd" label="Trend" data={[3, 1, 2]} domain={domain} />,
    ],
    ['empty line', <LineChart key="e" label="Spot" labels={[]} series={[]} />],
  ])('%s renders a labelled image and axe finds nothing', async (_name, chart) => {
    const { container } = setup(chart)
    expect(container.querySelector('[role="img"]')).toBeTruthy()
    await expectNoAxeViolations(container)
  })
})

describe('axisScales', () => {
  it('formats domain x ticks and y ticks through the given callbacks', () => {
    const scales = axisScales(true, (v) => `$${v.toFixed(2)}`, domain)
    expect((scales.x.scale as unknown as { domain: () => number[] }).domain()).toEqual([0, 10])
    const xTick = scales.x.axis.ticks.format
    const yAxis = scales.y.axis
    expect(yAxis).not.toBe(false)
    const yTick = yAxis ? yAxis.ticks.format : undefined
    expect(xTick?.(5)).toBe('5h')
    expect(yTick?.(-1.5)).toBe('$-1.50')
    expect(yTick?.(0)).toBe('$0.00')
  })

  it('leaves ticks unformatted without callbacks', () => {
    const scales = axisScales(false)
    expect(scales.y.axis).toBe(false)
    const shown = axisScales(true).y.axis
    expect(shown && 'format' in shown.ticks).toBe(false)
    // A category x is the label index; its ticks read the label.
    const labelled = axisScales(false, undefined, undefined, ['Mon', 'Tue'])
    expect(labelled.x.axis.ticks.format?.(1)).toBe('Tue')
    expect(labelled.x.axis.ticks.format?.(5)).toBe('')
  })
})

describe('Chart range control', () => {
  it('controlled: the range prop wins, clicks and arrows report the choice', async () => {
    const onRangeChange = vi.fn()
    const { user, getByRole } = setup(
      <LineChart
        label="Spot"
        title="Spot"
        labels={labels}
        series={series}
        range="1W"
        onRangeChange={onRangeChange}
      />
    )
    await user.click(getByRole('radio', { name: '1Y' }))
    expect(onRangeChange).toHaveBeenLastCalledWith('1Y')
    expect(getByRole('radio', { name: '1W' }).getAttribute('aria-checked')).toBe('true')
    getByRole('radio', { name: '1W' }).focus()
    expect(getByRole('radio', { name: '1W' }).tabIndex).toBe(0)
    await user.keyboard('{ArrowRight}')
    expect(onRangeChange).toHaveBeenLastCalledWith('1M')
    await user.keyboard('{Home}')
    expect(onRangeChange).toHaveBeenLastCalledWith('1D')
  })

  it('through state, custom options move the checked chip', async () => {
    function Harness() {
      const [range, setRange] = React.useState('A')
      return (
        <LineChart
          label="Spot"
          labels={labels}
          series={series}
          range={range}
          onRangeChange={setRange}
          rangeOptions={['A', 'B']}
        />
      )
    }
    const { user, getByRole } = setup(<Harness />)
    await user.click(getByRole('radio', { name: 'B' }))
    expect(getByRole('radio', { name: 'B' }).getAttribute('aria-checked')).toBe('true')
  })
})

describe('xTickValues', () => {
  const day = { min: 0, max: 1200 }
  it('three labels at phone width, eight at desktop, evenly spaced and off the edges', () => {
    const phone = xTickValues(day, 390)
    expect(phone).toEqual([200, 600, 1000])
    const desktop = xTickValues(day, 1440)
    expect(desktop).toHaveLength(8)
    const gaps = desktop.slice(1).map((v, i) => v - desktop[i])
    for (const g of gaps) expect(g).toBeCloseTo(150)
    expect(desktop[0]).toBeGreaterThan(day.min)
    expect(desktop[7]).toBeLessThan(day.max)
  })
  it('never fewer than three, never more than eight, one value for an empty span', () => {
    expect(xTickValues(day, 100)).toHaveLength(3)
    expect(xTickValues(day, 4000)).toHaveLength(8)
    expect(xTickValues({ min: 5, max: 5 }, 1440)).toEqual([5])
  })
  it('axisScales puts them on a domain x and not on a category x', () => {
    expect(axisScales(true, undefined, { x: [], ...day }, [], 390).x.axis.ticks).toMatchObject({
      values: [200, 600, 1000],
    })
    expect('values' in axisScales(true, undefined, undefined, ['a'], 390).x.axis.ticks).toBe(false)
  })
})
