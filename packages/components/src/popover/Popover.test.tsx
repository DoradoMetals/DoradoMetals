import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import * as React from 'react'

import { Popover } from './Popover'
import { expectNoAxeViolations } from '../test/axe'
import { expectNoHoverLook, expectNotAllowedCursor } from '../test/disabledClasses'

describe('Popover', () => {
  it('opens its panel from the trigger and closes on Escape', async () => {
    const onOpenChange = vi.fn()
    const { getByRole, queryByText, getByText, container } = render(
      <Popover
        label="Metal"
        value="Gold"
        panel={<span>panel body</span>}
        onOpenChange={onOpenChange}
      />
    )
    const trigger = getByRole('button', { name: /Metal/ })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(queryByText('panel body')).toBeNull()
    fireEvent.click(trigger)
    expect(getByText('panel body')).toBeTruthy()
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    await expectNoAxeViolations(container)
    fireEvent.keyDown(trigger, { key: 'Escape' })
    expect(queryByText('panel body')).toBeNull()
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('closes on an outside press', () => {
    const { getByRole, queryByText } = render(
      <Popover label="L" panel={<span>panel body</span>} defaultOpen />
    )
    expect(queryByText('panel body')).toBeTruthy()
    fireEvent.mouseDown(document.body)
    expect(queryByText('panel body')).toBeNull()
    expect(getByRole('button').getAttribute('aria-expanded')).toBe('false')
  })

  it('shows the placeholder when empty and the value when filled', () => {
    const { getByText, rerender } = render(<Popover label="L" />)
    expect(getByText('Select an option').className).toContain('text-placeholder')
    rerender(<Popover label="L" value="Gold" />)
    expect(getByText('Gold').className).not.toContain('text-placeholder')
  })

  it('error marks the trigger invalid and the label destructive', () => {
    const { getByRole, getByText } = render(<Popover label="Lbl" state="error" />)
    expect(getByRole('button').getAttribute('aria-invalid')).toBe('true')
    expect(getByRole('button').className).toContain('border-destructive')
    expect(getByText('Lbl').className).toContain('text-destructive')
  })

  it('disabled cannot open', () => {
    const { getByRole, queryByText } = render(
      <Popover label="L" state="disabled" panel={<span>panel body</span>} defaultOpen />
    )
    expect((getByRole('button') as HTMLButtonElement).disabled).toBe(true)
    expect(queryByText('panel body')).toBeNull()
    expect(getByRole('button').className).toContain('bg-muted')
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. The trigger is a
// native button on the Field chassis with `cursor-pointer` beside it. The chassis hid the pointer
// from a disabled trigger; it now carries `disabled:cursor-not-allowed` (the variant beats the bare
// cursor-pointer) and takes the pointer, and the native `disabled` attribute stops the click.
describe('a disabled Popover shows the not-allowed cursor', () => {
  const tokens = (el: Element) => Array.from(el.classList)

  it('the trigger carries disabled:cursor-not-allowed and no own pointer-events-none', () => {
    const { getByRole } = render(<Popover label="L" state="disabled" panel={<span>body</span>} />)
    expectNotAllowedCursor(tokens(getByRole('button')), 'disabled:cursor-not-allowed', 'trigger')
  })

  it('an enabled trigger shows the pointer, and a disabled one does not change on hover', () => {
    const enabled = render(<Popover label="L" panel={<span>body</span>} />)
    expect(tokens(enabled.getByRole('button'))).toContain('cursor-pointer')
    enabled.unmount()
    const { getByRole } = render(<Popover label="L" state="disabled" panel={<span>body</span>} />)
    expectNoHoverLook(tokens(getByRole('button')), 'trigger')
  })

  it('a pointer-down and a click open nothing and report nothing', () => {
    const onOpenChange = vi.fn()
    const { getByRole, queryByText } = render(
      <Popover
        label="L"
        state="disabled"
        panel={<span>panel body</span>}
        onOpenChange={onOpenChange}
      />
    )
    fireEvent.pointerDown(getByRole('button'), { button: 0 })
    fireEvent.click(getByRole('button'))
    expect(queryByText('panel body')).toBeNull()
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
