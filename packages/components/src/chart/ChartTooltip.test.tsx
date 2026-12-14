import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import * as React from 'react'

import { ChartTooltipBody, LineChart, tooltipContent } from './Chart'

describe('Chart range chips with no data', () => {
  it('disables the ranges named and keeps the others choosable', () => {
    const onRangeChange = vi.fn()
    const { getByRole } = render(
      <LineChart
        labels={[]}
        series={[{ label: 'Gold', data: [1, 2] }]}
        label="Gold price"
        range="1D"
        rangeDisabled={['1M', '1Y']}
        onRangeChange={onRangeChange}
      />
    )
    expect((getByRole('radio', { name: '1M' }) as HTMLButtonElement).disabled).toBe(true)
    expect((getByRole('radio', { name: '1Y' }) as HTMLButtonElement).disabled).toBe(true)
    expect((getByRole('radio', { name: '1W' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(getByRole('radio', { name: '1M' }))
    expect(onRangeChange).not.toHaveBeenCalled()
    fireEvent.click(getByRole('radio', { name: '1W' }))
    expect(onRangeChange).toHaveBeenLastCalledWith('1W')
  })

  it('moves the tab stop off a disabled chosen range', () => {
    const { getAllByRole } = render(
      <LineChart
        labels={[]}
        series={[{ label: 'Gold', data: [1] }]}
        label="Gold price"
        range="1Y"
        rangeDisabled={['1Y']}
        onRangeChange={vi.fn()}
      />
    )
    expect(getAllByRole('radio').map((r) => r.getAttribute('tabindex'))).toEqual([
      '0',
      '-1',
      '-1',
      '-1',
    ])
  })
})

type Point = Parameters<ReturnType<typeof tooltipContent>>[0][number]

function point(x: number, y: number, series: string, slot: number): Point {
  return { xValue: x, yValue: y, datum: { series, slot, index: 0, x, y } } as Point
}

describe('Chart tooltip', () => {
  it('titles the point with the formatted x and lists one line per series', () => {
    const content = tooltipContent(
      (x) => `at ${x}`,
      (y) => `$${y.toFixed(2)}`
    )
    const items = [
      point(1_765_000_000_000, 2000, 'Gold bid', 0),
      point(1_765_000_000_000, 2010.5, 'Gold ask', 1),
    ]
    const tip = content(items)
    expect(tip.title).toBe('at 1765000000000')
    expect(tip.rows.map((r) => `${r.label} · ${r.value}`)).toEqual([
      'Gold bid · $2000.00',
      'Gold ask · $2010.50',
    ])
    expect(tip.rows.map((r) => r.color)).toEqual([
      'var(--color-primary)',
      'var(--color-muted-foreground)',
    ])
    expect(content([]).title).toBe('')
    // Rows keep series order whatever order the points arrive in.
    expect(content([...items].reverse()).rows.map((r) => r.label)).toEqual(['Gold bid', 'Gold ask'])

    const { getAllByRole, getByText } = render(<ChartTooltipBody content={tip} />)
    expect(getByText('at 1765000000000').className).toContain('text-muted-foreground')
    const rows = getAllByRole('listitem')
    expect(rows.map((r) => r.textContent)).toEqual(['Gold bid · $2000.00', 'Gold ask · $2010.50'])
    const swatch = rows[0].querySelector('span[aria-hidden="true"]')!
    expect(swatch.className).toContain('size-2')
    expect(swatch.className).toContain('rounded-full')
  })

  it('the body carries the surface: highest token, border, 4 px corners, 12 by 8 padding', () => {
    // TanStack strips its own card styling once a custom body renders, so the
    // surface must be on the body or the tooltip floats bare over the plot.
    const surface = ['bg-highest', 'border', 'border-border', 'rounded-sm', 'px-sm', 'py-xs']
    const { container, rerender } = render(<ChartTooltipBody content={{ title: 't', rows: [] }} />)
    for (const c of surface) expect(container.firstElementChild!.classList).toContain(c)
    rerender(<ChartTooltipBody content="plain" />)
    for (const c of surface) expect(container.firstElementChild!.classList).toContain(c)
  })
})
