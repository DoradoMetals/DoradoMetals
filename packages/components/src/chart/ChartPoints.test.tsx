import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import * as React from 'react'

import { LineChart, Sparkline } from './Chart'
import { expectNoAxeViolations } from '../test/axe'

function radii(container: Element, slot = 0) {
  return [...container.querySelectorAll(`[data-ts-key="points-${slot}"] circle`)].map((c) =>
    c.getAttribute('r')
  )
}

// The x of each vertex on an SVG path: M x,y then cubic segments, whose
// every third pair is the vertex.
function vertexXs(d: string): number[] {
  const pairs = [...d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => Number(m[1]))
  return [pairs[0], ...pairs.slice(1).filter((_, i) => i % 3 === 2)]
}

describe('LineChart points', () => {
  it('Show points reaches the rendered chart (1102:10)', () => {
    const { container, rerender } = render(
      <LineChart
        labels={['a', 'b', 'c']}
        series={[{ label: 'Gold', data: [1, 2, 3] }]}
        label="Gold"
        points
      />
    )
    expect(radii(container)).toEqual(['4', '4', '4'])
    const ring = container.querySelector('[data-ts-key="points-0"] circle')!
    expect(ring.getAttribute('stroke')).toBe('var(--color-card)')
    expect(ring.getAttribute('stroke-width')).toBe('2')
    rerender(
      <LineChart
        labels={['a', 'b', 'c']}
        series={[{ label: 'Gold', data: [1, 2, 3] }]}
        label="Gold"
      />
    )
    expect(radii(container)).toEqual(['0', '0', '4'])
  })

  it('draws one path per series, the primary in the primary token, the rest muted', () => {
    const { container } = render(
      <LineChart
        labels={['a', 'b', 'c']}
        series={[
          { label: 'Gold', data: [1, 2, 3] },
          { label: 'Silver', data: [3, 2, 1] },
        ]}
        label="Metals"
      />
    )
    const paths = [...container.querySelectorAll('.ts-chart__line path')]
    expect(paths.map((p) => p.getAttribute('stroke'))).toEqual([
      'var(--color-primary)',
      'var(--color-muted-foreground)',
    ])
    expect(vertexXs(paths[0].getAttribute('d')!)).toHaveLength(3)
    expect(radii(container, 1)).toEqual(['0', '0', '0'])
  })

  it('the line chart with points passes axe', async () => {
    const { container } = render(
      <LineChart
        labels={['a', 'b']}
        series={[{ label: 'Gold', data: [1, 2] }]}
        label="Gold"
        points
      />
    )
    await expectNoAxeViolations(container)
  })
})

describe('Sparkline (884:4)', () => {
  it('is a 1.5 px success line with no axes, grid or points', () => {
    const { container } = render(<Sparkline data={[1, 3, 2, 4]} label="Trend" />)
    const path = container.querySelector('.ts-chart__line path')!
    expect(path.getAttribute('stroke')).toBe('var(--color-success)')
    expect(path.getAttribute('stroke-width')).toBe('1.5')
    expect(container.querySelector('.ts-chart__axes, .ts-chart__grid, circle')).toBeNull()
  })

  it('a falling or down series paints destructive', () => {
    const { container, rerender } = render(<Sparkline data={[4, 1]} label="Trend" />)
    const stroke = () => container.querySelector('.ts-chart__line path')!.getAttribute('stroke')
    expect(stroke()).toBe('var(--color-destructive)')
    rerender(<Sparkline data={[1, 4]} label="Trend" direction="down" />)
    expect(stroke()).toBe('var(--color-destructive)')
  })

  it('without a domain the points are evenly spaced by index; with one they follow x', () => {
    const { container, rerender } = render(<Sparkline data={[1, 3, 2]} label="Trend" />)
    const xs = () => vertexXs(container.querySelector('.ts-chart__line path')!.getAttribute('d')!)
    const even = xs()
    expect(even).toHaveLength(3)
    expect(even[1] - even[0]).toBeCloseTo(even[2] - even[1], 1)
    rerender(
      <Sparkline data={[1, 3, 2]} label="Trend" domain={{ x: [0, 2, 10], min: 0, max: 10 }} />
    )
    const spaced = xs()
    expect((spaced[2] - spaced[1]) / (spaced[1] - spaced[0])).toBeCloseTo(4, 1)
  })
})
