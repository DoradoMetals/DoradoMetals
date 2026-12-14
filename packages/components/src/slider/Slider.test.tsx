import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import * as React from 'react'

import { Slider } from './Slider'
import { expectNoAxeViolations } from '../test/axe'
import {
  expectNoHoverLook,
  expectNotAllowedEverywhere,
  expectShowsNotAllowed,
} from '../test/disabledClasses'

describe('Slider', () => {
  it('exposes value through slider role, and axe finds nothing', async () => {
    const { container } = render(
      <Slider aria-label="Purity" min={0} max={100} defaultValue={[40]} />
    )
    const thumb = container.querySelector('[role="slider"]') as HTMLElement
    expect(thumb.getAttribute('aria-valuenow')).toBe('40')
    expect(thumb.getAttribute('aria-valuemax')).toBe('100')
    await expectNoAxeViolations(container)
  })

  it('arrow keys step the value', () => {
    const onValueChange = vi.fn()
    const { container } = render(
      <Slider
        aria-label="Purity"
        min={0}
        max={10}
        step={1}
        defaultValue={[5]}
        onValueChange={onValueChange}
      />
    )
    fireEvent.keyDown(container.querySelector('[role="slider"]')!, { key: 'ArrowRight' })
    expect(onValueChange).toHaveBeenCalledWith([6])
  })

  it('the fill swaps to border/strong when disabled, not just a dimmed primary (31:115)', () => {
    const { container } = render(
      <Slider aria-label="Purity" min={0} max={100} defaultValue={[50]} disabled />
    )
    const range = container.querySelector('.bg-primary') as HTMLElement
    expect(range.className).toContain('data-[disabled]:bg-border-strong')
  })

  it('carries its own trailing percentage readout by default (31:115)', () => {
    const { getByText } = render(
      <Slider aria-label="Purity" min={0} max={100} defaultValue={[40]} />
    )
    expect(getByText('40%')).toBeTruthy()
  })

  it('showValue=false hides the readout, for SliderField to replace it (99:210)', () => {
    const { queryByText } = render(
      <Slider aria-label="Purity" min={0} max={100} defaultValue={[40]} showValue={false} />
    )
    expect(queryByText('40%')).toBe(null)
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. A disabled Slider
// is a Radix part marked `data-disabled`. Its root carried `data-[disabled]:pointer-events-none`,
// which the track and the thumb inherited, so the pointer fell through to whatever lay beneath;
// the thumb also kept `cursor-grab`. The root takes the pointer and shows not-allowed, the thumb
// says so too (its own grab cursor would otherwise win), and Radix itself refuses the drag and
// the keys.
describe('a disabled Slider shows the not-allowed cursor', () => {
  const disabled = () =>
    render(<Slider aria-label="Purity" min={0} max={100} defaultValue={[50]} disabled />)
  const rootOf = (container: HTMLElement) => container.querySelector('.touch-none') as HTMLElement

  it('the root shows not-allowed and switches its own pointer events on', () => {
    const { container } = disabled()
    expect(rootOf(container).hasAttribute('data-disabled')).toBe(true)
    expectShowsNotAllowed(rootOf(container), 'disabled slider root')
  })

  it('a pointer over the track, the fill or the thumb shows not-allowed, not the grab hand', () => {
    const { container } = disabled()
    expectNotAllowedEverywhere(rootOf(container), 'disabled slider')
  })

  it('does not change on hover', () => {
    const { container } = disabled()
    expectNoHoverLook(Array.from(rootOf(container).classList), 'root')
    expectNoHoverLook(Array.from(container.querySelector('[role="slider"]')!.classList), 'thumb')
  })

  it('an enabled slider keeps the grab hand on its thumb', () => {
    const { container } = render(<Slider aria-label="Purity" defaultValue={[50]} />)
    expect(Array.from(container.querySelector('[role="slider"]')!.classList)).toContain(
      'cursor-grab'
    )
  })

  // The outer span holds the Radix root, the gap and the `NN%` readout, and it is dimmed by class
  // only. A pointer over the readout or the gap showed the default arrow beside a not-allowed track.
  it('a pointer over the readout or the gap beside a disabled slider shows not-allowed', () => {
    const { container } = disabled()
    expectNotAllowedEverywhere(container.firstElementChild!, 'disabled slider and its readout')
  })

  it('an enabled slider does not say not-allowed on its outer span', () => {
    const { container } = render(<Slider aria-label="Purity" defaultValue={[50]} />)
    expect(Array.from(container.firstElementChild!.classList)).not.toContain('cursor-not-allowed')
  })
})

// Radix refuses the drag and the keys itself; the thumb leaves the tab order.
describe('a disabled Slider does nothing', () => {
  it('a pointer press on the track, and the arrow, page and end keys, move nothing and report nothing', () => {
    const onValueChange = vi.fn()
    const onValueCommit = vi.fn()
    const { container } = render(
      <Slider
        aria-label="Purity"
        min={0}
        max={10}
        step={1}
        defaultValue={[5]}
        disabled
        onValueChange={onValueChange}
        onValueCommit={onValueCommit}
      />
    )
    const thumb = container.querySelector('[role="slider"]') as HTMLElement
    fireEvent.pointerDown(container.querySelector('.touch-none')!, { button: 0, clientX: 90 })
    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'PageUp', 'Home', 'End']) {
      fireEvent.keyDown(thumb, { key })
    }
    expect(onValueChange).not.toHaveBeenCalled()
    expect(onValueCommit).not.toHaveBeenCalled()
    expect(thumb.getAttribute('aria-valuenow')).toBe('5')
    expect(thumb.hasAttribute('tabindex')).toBe(false)
  })

  // Button's answer, kept for every disabled control: the click does not reach a clickable parent.
  // The outer span is disabled by class only, and its own surface takes the pointer.
  it('a click on the disabled outer span itself does not reach a clickable parent', () => {
    const onParent = vi.fn()
    const { container } = render(
      <div onClick={onParent}>
        <Slider aria-label="Purity" defaultValue={[50]} disabled />
      </div>
    )
    fireEvent.click(container.firstElementChild!.firstElementChild!)
    expect(onParent).not.toHaveBeenCalled()
  })

  it('an enabled slider still lets a click on its outer span reach a clickable parent', () => {
    const onParent = vi.fn()
    const { container } = render(
      <div onClick={onParent}>
        <Slider aria-label="Purity" defaultValue={[50]} />
      </div>
    )
    fireEvent.click(container.firstElementChild!.firstElementChild!)
    expect(onParent).toHaveBeenCalledTimes(1)
  })
})
