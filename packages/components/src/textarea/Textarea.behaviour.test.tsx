import { describe, expect, it, vi } from 'vitest'
import { fireEvent } from '@testing-library/react'
import * as React from 'react'

import { Textarea, type TextareaProps } from './Textarea'
import { classList, setup } from '../test/render'
import { expectNoAxeViolations } from '../test/axe'
import { expectNoHoverLook, expectNotAllowedCursor } from '../test/disabledClasses'

describe('Textarea', () => {
  it.each([
    ['default', {}],
    ['message', { message: 'Optional' }],
    ['invalid', { invalid: true, message: 'Too long' }],
    ['success', { success: true, message: 'Saved' }],
    ['disabled', { disabled: true }],
    ['count with max', { showCount: true, maxLength: 10 }],
  ])('%s renders and axe finds nothing', async (_name, props: Partial<TextareaProps>) => {
    const { container, getByLabelText } = setup(<Textarea label="Notes" {...props} />)
    expect(getByLabelText('Notes')).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('the default area keeps its class list', () => {
    const { getByRole } = setup(<Textarea label="Notes" />)
    expect(classList(getByRole('textbox'))).toMatchInlineSnapshot(`
      [
        "bg-card",
        "border",
        "border-border",
        "disabled:cursor-not-allowed",
        "disabled:opacity-50",
        "disabled:text-foreground-disabled",
        "flex-1",
        "focus-visible:border-primary",
        "min-h-24",
        "outline-none",
        "placeholder:text-placeholder",
        "px-sm",
        "py-xs",
        "resize-y",
        "rounded-lg",
        "text-field",
        "text-foreground",
        "transition-colors",
        "w-full",
      ]
    `)
  })

  it('uncontrolled: typing updates the count and clearing resets it', async () => {
    const onChange = vi.fn()
    const { user, getByRole, getByText } = setup(
      <Textarea label="Notes" showCount maxLength={20} defaultValue="ab" onChange={onChange} />
    )
    expect(getByText('2 / 20')).toBeTruthy()
    await user.type(getByRole('textbox'), 'cd')
    expect(getByText('4 / 20')).toBeTruthy()
    expect(onChange).toHaveBeenCalledTimes(2)
    await user.clear(getByRole('textbox'))
    expect(getByText('0 / 20')).toBeTruthy()
  })

  it('controlled: the value prop wins and the count follows the prop', async () => {
    const onChange = vi.fn()
    const { user, getByRole, getByText, rerender } = setup(
      <Textarea label="Notes" showCount value="abc" onChange={onChange} />
    )
    await user.type(getByRole('textbox'), 'x')
    expect(onChange).toHaveBeenCalled()
    expect((getByRole('textbox') as HTMLTextAreaElement).value).toBe('abc')
    expect(getByText('3')).toBeTruthy()
    rerender(<Textarea label="Notes" showCount value="abcdef" onChange={onChange} />)
    expect(getByText('6')).toBeTruthy()
  })

  it('a value over the max reads destructive; describedby joins message, count and the caller', () => {
    const { getByRole, getByText } = setup(
      <Textarea
        id="n"
        label="Notes"
        message="Hint"
        showCount
        maxLength={3}
        value="abcdef"
        onChange={() => {}}
        aria-describedby="extra"
      />
    )
    expect(getByText('6 / 3').className).toContain('text-destructive')
    expect(getByRole('textbox').getAttribute('aria-describedby')).toBe('n-message n-count extra')
  })

  it('controlled through state accepts multi-line input', async () => {
    function Harness() {
      const [value, setValue] = React.useState('')
      return <Textarea label="Notes" value={value} onChange={(e) => setValue(e.target.value)} />
    }
    const { user, getByRole } = setup(<Harness />)
    await user.type(getByRole('textbox'), 'one{Enter}two')
    expect((getByRole('textbox') as HTMLTextAreaElement).value).toBe('one\ntwo')
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. The textarea
// carried both `disabled:pointer-events-none` and `disabled:cursor-not-allowed`; the first hid the
// pointer from it, so the second could never show. It keeps the cursor and takes the pointer; the
// native `disabled` attribute stops the typing.
describe('a disabled Textarea shows the not-allowed cursor', () => {
  it('carries disabled:cursor-not-allowed and no own pointer-events-none', () => {
    const { getByRole } = setup(<Textarea label="Notes" disabled />)
    expectNotAllowedCursor(
      classList(getByRole('textbox')),
      'disabled:cursor-not-allowed',
      'textarea'
    )
  })

  it('does not change on hover', () => {
    const { getByRole } = setup(<Textarea label="Notes" disabled />)
    expectNoHoverLook(classList(getByRole('textbox')), 'textarea')
  })

  it('passes no pointer-down to a wrapper, and an enabled one does', () => {
    const onPointerDown = vi.fn()
    const { getByRole, rerender } = setup(
      <Textarea label="Notes" disabled onPointerDown={onPointerDown} />
    )
    fireEvent.pointerDown(getByRole('textbox'), { button: 0 })
    expect(onPointerDown).not.toHaveBeenCalled()
    rerender(<Textarea label="Notes" onPointerDown={onPointerDown} />)
    fireEvent.pointerDown(getByRole('textbox'), { button: 0 })
    expect(onPointerDown).toHaveBeenCalledTimes(1)
  })

  it('a click and a key press reach no handler and change no value or count', async () => {
    const handlers = { onClick: vi.fn(), onKeyDown: vi.fn(), onChange: vi.fn(), onFocus: vi.fn() }
    const { user, getByRole, getByText } = setup(
      <Textarea label="Notes" disabled defaultValue="ab" showCount maxLength={20} {...handlers} />
    )
    const area = getByRole('textbox') as HTMLTextAreaElement
    await user.click(area)
    await user.tab()
    await user.keyboard('cd{Enter}')
    expect(area.value).toBe('ab')
    expect(getByText('2 / 20')).toBeTruthy()
    expect(document.activeElement).not.toBe(area)
    expect(handlers.onClick).not.toHaveBeenCalled()
    expect(handlers.onKeyDown).not.toHaveBeenCalled()
    expect(handlers.onChange).not.toHaveBeenCalled()
    expect(handlers.onFocus).not.toHaveBeenCalled()
  })
})
