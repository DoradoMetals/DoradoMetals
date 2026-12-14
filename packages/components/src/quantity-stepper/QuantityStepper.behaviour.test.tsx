import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'

import { QuantityStepper } from './QuantityStepper'
import { classList, setup } from '../test/render'
import { expectNoAxeViolations } from '../test/axe'
import {
  expectNoHoverLook,
  expectNotAllowedCursor,
  expectNotAllowedEverywhere,
  expectShowsNotAllowed,
} from '../test/disabledClasses'

function Harness({ initial = 2, min, max }: { initial?: number; min?: number; max?: number }) {
  const [value, setValue] = React.useState(initial)
  return <QuantityStepper label="Coins" value={value} onChange={setValue} min={min} max={max} />
}

const box = (getByRole: (role: string) => HTMLElement) =>
  getByRole('spinbutton') as HTMLInputElement

describe('QuantityStepper behaviour', () => {
  it.each([
    ['default', { value: 2 }],
    ['at min', { value: 1 }],
    ['at max', { value: 99 }],
    ['disabled', { value: 2, disabled: true }],
  ])('%s renders and axe finds nothing', async (_name, props) => {
    const { container } = setup(<QuantityStepper onChange={() => {}} {...props} />)
    expect(container.querySelector('[role="spinbutton"]')).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('the buttons step and stop at the bounds', async () => {
    const { user, getByRole } = setup(<Harness initial={2} min={1} max={3} />)
    await user.click(getByRole('button', { name: 'Increase quantity' }))
    expect(box(getByRole).value).toBe('3')
    expect(getByRole('button', { name: 'Increase quantity' })).toHaveProperty('disabled', true)
    await user.click(getByRole('button', { name: 'Decrease quantity' }))
    await user.click(getByRole('button', { name: 'Decrease quantity' }))
    expect(box(getByRole).value).toBe('1')
    expect(getByRole('button', { name: 'Decrease quantity' })).toHaveProperty('disabled', true)
  })

  it('keys: ArrowUp, ArrowDown, Home and End move within the bounds', async () => {
    const { user, getByRole } = setup(<Harness initial={5} min={1} max={10} />)
    box(getByRole).focus()
    await user.keyboard('{ArrowUp}')
    expect(box(getByRole).value).toBe('6')
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(box(getByRole).value).toBe('4')
    await user.keyboard('{End}')
    expect(box(getByRole).value).toBe('10')
    await user.keyboard('{End}{Home}')
    expect(box(getByRole).value).toBe('1')
    await user.keyboard('{Home}{ArrowDown}')
    expect(box(getByRole).value).toBe('1')
  })

  it('typing keeps digits, Enter or blur commits clamped, and an empty draft reverts', async () => {
    const { user, getByRole } = setup(<Harness initial={5} min={1} max={20} />)
    await user.clear(box(getByRole))
    await user.type(box(getByRole), '1a5{Enter}')
    expect(box(getByRole).value).toBe('15')
    await user.clear(box(getByRole))
    await user.type(box(getByRole), '99')
    await user.tab()
    expect(box(getByRole).value).toBe('20')
    await user.clear(box(getByRole))
    await user.tab()
    expect(box(getByRole).value).toBe('20')
  })

  it('controlled: the value prop wins and onChange is not called for no change', async () => {
    const onChange = vi.fn()
    const { user, getByRole } = setup(<QuantityStepper value={4} onChange={onChange} />)
    await user.click(getByRole('button', { name: 'Increase quantity' }))
    expect(onChange).toHaveBeenCalledWith(5)
    expect(box(getByRole).value).toBe('4')
    onChange.mockClear()
    await user.clear(box(getByRole))
    await user.type(box(getByRole), '4{Enter}')
    expect(onChange).not.toHaveBeenCalled()
    expect(getByRole('group', { name: 'Quantity' })).toBeTruthy()
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. The root is a div
// that is disabled by class only: it carried `pointer-events-none`, which its two buttons and its
// input inherited, so a disabled stepper showed whatever lay beneath it. The root now carries
// `cursor-not-allowed` and takes the pointer; the buttons and the input are natively `disabled`
// (which stops the click, the focus and the typing), and a browser gives each of them its own
// cursor and ignores the root's, so each carries its own not-allowed cursor.
describe('a disabled QuantityStepper shows the not-allowed cursor', () => {
  const disabled = () =>
    setup(<QuantityStepper label="Coins" value={5} onChange={() => {}} disabled />)

  it('the root carries cursor-not-allowed and no own pointer-events-none', () => {
    const { getByRole } = disabled()
    expectNotAllowedCursor(classList(getByRole('group')), 'cursor-not-allowed', 'root')
  })

  it('a pointer over the root, either button or the input shows not-allowed', () => {
    const { getByRole } = disabled()
    expectNotAllowedEverywhere(getByRole('group'), 'disabled stepper')
  })

  // The two buttons share one class list in every state, so the guard is needed whichever way the
  // disabled stepper keeps the pointer from them.
  it('neither step button changes on hover while the stepper is disabled', () => {
    const { getByRole } = disabled()
    for (const name of ['Decrease quantity', 'Increase quantity']) {
      expectNoHoverLook(classList(getByRole('button', { name })), name)
    }
    expectNoHoverLook(classList(getByRole('group')), 'root')
  })

  it('a step button that is disabled only at its limit shows not-allowed and does not change on hover', () => {
    const atMin = setup(<QuantityStepper value={1} onChange={() => {}} min={1} max={9} />)
    const dec = atMin.getByRole('button', { name: 'Decrease quantity' })
    expect(dec).toHaveProperty('disabled', true)
    expectShowsNotAllowed(dec, 'decrease at min')
    expectNoHoverLook(classList(dec), 'decrease at min')
    atMin.unmount()
    const atMax = setup(<QuantityStepper value={9} onChange={() => {}} min={1} max={9} />)
    const inc = atMax.getByRole('button', { name: 'Increase quantity' })
    expect(inc).toHaveProperty('disabled', true)
    expectShowsNotAllowed(inc, 'increase at max')
    expectNoHoverLook(classList(inc), 'increase at max')
  })

  // The exact token: a guard turned inside out (`disabled:hover:bg-accent`) also ends in
  // `hover:bg-accent`, so only the full spelling proves an enabled button lights.
  it('an enabled stepper does not say not-allowed, and its enabled button still lights on hover', () => {
    const { getByRole } = setup(<QuantityStepper value={5} onChange={() => {}} />)
    expect(classList(getByRole('group'))).not.toContain('cursor-not-allowed')
    for (const name of ['Decrease quantity', 'Increase quantity']) {
      expect(classList(getByRole('button', { name })), name).toContain('enabled:hover:bg-accent')
    }
  })
})

// The root takes the pointer now, so a click on it must go nowhere: the buttons and the input are
// disabled and are sent none, and a click on the root's own surface stops there.
describe('a disabled QuantityStepper does nothing', () => {
  it('a click on either button or the input, and every key, report no change and move no focus', async () => {
    const onChange = vi.fn()
    const { user, getByRole } = setup(
      <QuantityStepper label="Coins" value={5} onChange={onChange} min={1} max={10} disabled />
    )
    await user.click(getByRole('button', { name: 'Increase quantity' }))
    await user.click(getByRole('button', { name: 'Decrease quantity' }))
    await user.click(box(getByRole))
    await user.tab()
    await user.keyboard('{ArrowUp}{ArrowDown}{Home}{End}7{Enter}')
    expect(onChange).not.toHaveBeenCalled()
    expect(box(getByRole).value).toBe('5')
    expect(document.activeElement).toBe(document.body)
  })

  // Button's answer, kept for every disabled control: the click does not reach a clickable parent.
  it('a click on a disabled button or the disabled input does not reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, getByRole } = setup(
      <div onClick={onParent}>
        <QuantityStepper label="Coins" value={5} onChange={() => {}} disabled />
      </div>
    )
    await user.click(getByRole('button', { name: 'Increase quantity' }))
    await user.click(getByRole('button', { name: 'Decrease quantity' }))
    await user.click(box(getByRole))
    expect(onParent).not.toHaveBeenCalled()
  })

  it('a click on the disabled root itself does not reach a clickable parent either', async () => {
    const onParent = vi.fn()
    const { user, getByRole } = setup(
      <div onClick={onParent}>
        <QuantityStepper label="Coins" value={5} onChange={() => {}} disabled />
      </div>
    )
    await user.click(getByRole('group'))
    expect(onParent).not.toHaveBeenCalled()
  })

  it('an enabled stepper still lets its click reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, getByRole } = setup(
      <div onClick={onParent}>
        <QuantityStepper label="Coins" value={5} onChange={() => {}} />
      </div>
    )
    await user.click(getByRole('group'))
    expect(onParent).toHaveBeenCalledTimes(1)
  })
})
