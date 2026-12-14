import { describe, expect, it, vi } from 'vitest'
import { fireEvent } from '@testing-library/react'
import * as React from 'react'

import { SliderField } from './SliderField'
import { classList, setup } from '../test/render'
import { expectNoAxeViolations } from '../test/axe'
import {
  expectNoHoverLook,
  expectNotAllowedCursor,
  expectNotAllowedEverywhere,
} from '../test/disabledClasses'

function Harness({ initial = 50 }: { initial?: number }) {
  const [value, setValue] = React.useState(initial)
  return (
    <SliderField
      label="Purity"
      unit="%"
      value={value}
      onValueChange={setValue}
      min={0}
      max={100}
      step={5}
    />
  )
}

const box = (getByRole: (role: string, options: { name: string }) => HTMLElement) =>
  getByRole('textbox', { name: 'Purity (%)' }) as HTMLInputElement

describe('SliderField', () => {
  it.each([
    ['default', {}],
    ['disabled', { disabled: true }],
    ['no unit', { unit: undefined }],
  ])('%s renders and axe finds nothing', async (_name, props) => {
    const { container } = setup(
      <SliderField label="Purity" unit="%" value={40} onValueChange={() => {}} {...props} />
    )
    expect(container.querySelector('[role="slider"]')).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('typing and Enter commits a clamped number', async () => {
    const { user, getByRole } = setup(<Harness />)
    await user.clear(box(getByRole))
    await user.type(box(getByRole), '250{Enter}')
    expect(box(getByRole).value).toBe('100')
    await user.clear(box(getByRole))
    await user.type(box(getByRole), '-5{Enter}')
    expect(box(getByRole).value).toBe('0')
  })

  it('blur commits; Escape drops the draft; a non-number is discarded', async () => {
    const { user, getByRole } = setup(<Harness initial={20} />)
    await user.clear(box(getByRole))
    await user.type(box(getByRole), '35')
    await user.tab()
    expect(box(getByRole).value).toBe('35')
    await user.clear(box(getByRole))
    await user.type(box(getByRole), '77{Escape}')
    expect(box(getByRole).value).toBe('35')
    await user.clear(box(getByRole))
    await user.type(box(getByRole), 'abc{Enter}')
    expect(box(getByRole).value).toBe('35')
  })

  it('the slider thumb moves by step with arrows, Home and End', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole } = setup(
      <SliderField label="Purity" value={50} onValueChange={onValueChange} step={5} />
    )
    getByRole('slider').focus()
    await user.keyboard('{ArrowRight}')
    expect(onValueChange).toHaveBeenLastCalledWith(55)
    await user.keyboard('{Home}')
    expect(onValueChange).toHaveBeenLastCalledWith(0)
    await user.keyboard('{End}')
    expect(onValueChange).toHaveBeenLastCalledWith(100)
  })

  it('controlled: the value prop wins over the slider', async () => {
    const { user, getByRole } = setup(
      <SliderField label="Purity" value={50} onValueChange={() => {}} />
    )
    getByRole('slider').focus()
    await user.keyboard('{ArrowRight}')
    expect(getByRole('slider').getAttribute('aria-valuenow')).toBe('50')
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. A disabled Slider
// Field is a wrapper disabled by class only. Its number box carried `pointer-events-none`, so the
// pointer fell through to whatever lay beneath, and its input has a cursor of its own. The root
// carries `cursor-not-allowed` and takes the pointer; the slider and the input are disabled
// themselves, and a browser gives the input its own cursor and ignores the root's.
describe('a disabled SliderField shows the not-allowed cursor', () => {
  const disabled = () =>
    setup(<SliderField label="Purity" unit="%" value={40} onValueChange={() => {}} disabled />)
  const rootOf = (container: HTMLElement) => container.firstElementChild as HTMLElement

  it('the root carries cursor-not-allowed and no own pointer-events-none', () => {
    const { container } = disabled()
    expectNotAllowedCursor(classList(rootOf(container)), 'cursor-not-allowed', 'root')
  })

  it('a pointer over the slider, its thumb, the number box or the unit shows not-allowed', () => {
    const { container } = disabled()
    expectNotAllowedEverywhere(rootOf(container), 'disabled slider field')
  })

  it('nothing on it changes on hover', () => {
    const { container, getByRole } = disabled()
    expectNoHoverLook(classList(rootOf(container)), 'root')
    expectNoHoverLook(classList(getByRole('textbox', { name: 'Purity (%)' })), 'input')
  })

  it('an enabled slider field does not say not-allowed', () => {
    const { container } = setup(
      <SliderField label="Purity" unit="%" value={40} onValueChange={() => {}} />
    )
    expect(classList(rootOf(container))).not.toContain('cursor-not-allowed')
  })
})

// Radix refuses the drag and the keys, and the input is natively disabled.
describe('a disabled SliderField does nothing', () => {
  it('typing, a click, a key press on the thumb and a press on the track move nothing', async () => {
    const onValueChange = vi.fn()
    const { user, container, getByRole } = setup(
      <SliderField label="Purity" unit="%" value={40} onValueChange={onValueChange} disabled />
    )
    const input = getByRole('textbox', { name: 'Purity (%)' }) as HTMLInputElement
    await user.click(input)
    await user.tab()
    await user.keyboard('77{Enter}')
    const thumb = container.querySelector('[role="slider"]') as HTMLElement
    fireEvent.pointerDown(container.querySelector('.touch-none')!, { button: 0, clientX: 90 })
    for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) fireEvent.keyDown(thumb, { key })
    expect(onValueChange).not.toHaveBeenCalled()
    expect(input.value).toBe('40')
    expect(thumb.getAttribute('aria-valuenow')).toBe('40')
  })

  // Button's answer, kept for every disabled control: the click does not reach a clickable parent.
  // The root is disabled by class only, and its own surface (the gap beside the box) takes the
  // pointer.
  it('a click on the disabled root itself does not reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, container } = setup(
      <div onClick={onParent}>
        <SliderField label="Purity" unit="%" value={40} onValueChange={() => {}} disabled />
      </div>
    )
    await user.click(container.firstElementChild!.firstElementChild as HTMLElement)
    expect(onParent).not.toHaveBeenCalled()
  })

  it('an enabled slider field still lets a click on its root reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, container } = setup(
      <div onClick={onParent}>
        <SliderField label="Purity" unit="%" value={40} onValueChange={() => {}} />
      </div>
    )
    await user.click(container.firstElementChild!.firstElementChild as HTMLElement)
    expect(onParent).toHaveBeenCalledTimes(1)
  })
})
