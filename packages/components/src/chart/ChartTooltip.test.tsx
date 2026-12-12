import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import * as React from 'react'

import { LineChart, tooltipOptions } from './Chart'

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

describe('Chart tooltip', () => {
  it('titles the point with the formatted x and lists one line per series', () => {
    const options = tooltipOptions(
      (x) => `at ${x}`,
      (y) => `$${y.toFixed(2)}`
    )
    const items = [
      { parsed: { x: 1_765_000_000_000, y: 2000 }, dataset: { label: 'Gold bid' } },
      { parsed: { x: 1_765_000_000_000, y: 2010.5 }, dataset: { label: 'Gold ask' } },
    ]
    expect(options.callbacks.title(items)).toBe('at 1765000000000')
    expect(items.map((item) => options.callbacks.label(item))).toEqual([
      'Gold bid · $2000.00',
      'Gold ask · $2010.50',
    ])
    expect(options.usePointStyle).toBe(true)
    expect(options.boxWidth).toBe(8)
    expect(options.cornerRadius).toBe(4)
    expect(options.padding).toEqual({ x: 12, y: 8 })
    expect(options.callbacks.title([])).toBe('')
  })
})
