import { describe, expect, it, vi } from 'vitest'
import { fireEvent } from '@testing-library/react'
import * as React from 'react'
import { Search } from '@dorado/icons'

import { Input, type InputProps } from './Input'
import { Field } from '../field/Field'
import { Button } from '../button/Button'
import { classList, setup } from '../test/render'
import { expectNoAxeViolations } from '../test/axe'
import {
  expectNoHoverLook,
  expectNotAllowedCursor,
  expectNotAllowedEverywhere,
  shownCursor,
} from '../test/disabledClasses'

const states: [string, Partial<InputProps>][] = [
  ['default', {}],
  ['placeholder', { placeholder: 'Search lots' }],
  ['filled', { defaultValue: 'PO-12' }],
  ['invalid', { invalid: true, message: 'Required' }],
  ['success', { success: true, message: 'Looks good' }],
  ['disabled', { disabled: true }],
  ['read only', { readOnly: true, defaultValue: 'Locked' }],
  ['leading icon', { leading: <Search aria-hidden /> }],
  ['leading label', { leadingLabel: '$' }],
  ['trailing', { trailing: 'oz' }],
  ['number', { type: 'number' }],
]

describe('Input state matrix', () => {
  it.each(states)('%s renders and axe finds nothing', async (_name, props) => {
    const { container, getByLabelText } = setup(<Input label="Weight" {...props} />)
    expect(getByLabelText('Weight')).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('the default control keeps its class list', () => {
    const { getByRole } = setup(<Input label="Weight" />)
    expect(classList(getByRole('textbox').parentElement)).toMatchInlineSnapshot(`
      [
        "aria-[invalid=true]:border-destructive",
        "bg-card",
        "border",
        "border-border",
        "data-[disabled]:cursor-not-allowed",
        "data-[disabled]:opacity-50",
        "data-[disabled]:text-foreground-disabled",
        "data-[invalid]:border-destructive",
        "disabled:cursor-not-allowed",
        "disabled:opacity-50",
        "disabled:text-foreground-disabled",
        "flex",
        "focus-visible:border-primary",
        "focus-visible:outline-none",
        "focus-within:border-primary",
        "gap-xs",
        "items-center",
        "min-h-(--control-lg)",
        "not-data-[disabled]:data-[readonly]:cursor-default",
        "px-sm",
        "rounded-lg",
        "text-field",
        "text-foreground",
        "transition-colors",
        "w-full",
      ]
    `)
  })
})

describe('Input behaviour', () => {
  it('uncontrolled: types and clears', async () => {
    const onChange = vi.fn()
    const { user, getByRole } = setup(<Input label="Note" onChange={onChange} />)
    const box = getByRole('textbox', { name: 'Note' }) as HTMLInputElement
    await user.type(box, 'Rings')
    expect(box.value).toBe('Rings')
    expect(onChange).toHaveBeenCalledTimes(5)
    await user.clear(box)
    expect(box.value).toBe('')
  })

  it('controlled: the value prop wins and onChange fires per key', async () => {
    const onChange = vi.fn()
    const { user, getByRole } = setup(<Input label="Note" value="Fixed" onChange={onChange} />)
    const box = getByRole('textbox') as HTMLInputElement
    await user.type(box, 'x')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(box.value).toBe('Fixed')
  })

  it('controlled through state follows typing', async () => {
    function Harness() {
      const [value, setValue] = React.useState('')
      return (
        <Input
          label="Note"
          value={value}
          onChange={(event) => setValue(event.target.value.toUpperCase())}
        />
      )
    }
    const { user, getByRole } = setup(<Harness />)
    await user.type(getByRole('textbox'), 'au')
    expect((getByRole('textbox') as HTMLInputElement).value).toBe('AU')
  })

  it('disabled and read only refuse typing', async () => {
    const { user, getByLabelText } = setup(
      <>
        <Input label="Off" disabled defaultValue="a" />
        <Input label="Locked" readOnly defaultValue="b" />
      </>
    )
    await user.type(getByLabelText('Off'), 'x')
    await user.type(getByLabelText('Locked'), 'x')
    expect((getByLabelText('Off') as HTMLInputElement).value).toBe('a')
    expect((getByLabelText('Locked') as HTMLInputElement).value).toBe('b')
  })

  it('a number field takes zero and negative values and asks for the decimal keypad', async () => {
    const { user, getByLabelText } = setup(<Input label="Grams" type="number" />)
    const box = getByLabelText('Grams') as HTMLInputElement
    expect(box.getAttribute('inputmode')).toBe('decimal')
    await user.type(box, '-0.5')
    expect(box.value).toBe('-0.5')
    await user.clear(box)
    await user.type(box, '0')
    expect(box.value).toBe('0')
  })

  it('the message joins a given describedby; an explicit id is kept', () => {
    const { getByRole } = setup(
      <Input id="w" label="Weight" message="Grams" aria-describedby="extra" />
    )
    expect(getByRole('textbox').id).toBe('w')
    expect(getByRole('textbox').getAttribute('aria-describedby')).toBe('w-message extra')
  })

  it('Tab moves label-less inputs in document order', async () => {
    const { user, getByPlaceholderText } = setup(
      <>
        <Input placeholder="First" aria-label="First" />
        <Input placeholder="Second" aria-label="Second" />
      </>
    )
    await user.tab()
    expect(document.activeElement).toBe(getByPlaceholderText('First'))
    await user.tab()
    expect(document.activeElement).toBe(getByPlaceholderText('Second'))
  })
})

describe('Field', () => {
  it.each([
    ['plain', {}],
    ['message', { message: 'Hint' }],
    ['invalid', { invalid: true, message: 'Wrong' }],
  ])('%s wraps its control and axe finds nothing', async (_name, props) => {
    const { container, getByLabelText } = setup(
      <Field label="Notes" htmlFor="notes" {...props}>
        <textarea id="notes" aria-describedby="outer" />
      </Field>
    )
    expect(getByLabelText('Notes')).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('wires the message and invalid state into the child and keeps its own describedby', () => {
    const { getByRole } = setup(
      <Field label="Notes" htmlFor="notes" message="Wrong" invalid>
        <textarea id="notes" aria-describedby="outer" />
      </Field>
    )
    expect(getByRole('textbox').getAttribute('aria-describedby')).toBe('outer notes-message')
    expect(getByRole('textbox').getAttribute('aria-invalid')).toBe('true')
  })

  it('without htmlFor or message it adds nothing; a non-element child passes through', () => {
    const { getByRole, getByText, rerender } = setup(
      <Field label="Notes">
        <textarea aria-label="Notes box" />
      </Field>
    )
    expect(getByRole('textbox').getAttribute('aria-describedby')).toBeNull()
    expect(getByRole('textbox').getAttribute('aria-invalid')).toBeNull()
    rerender(<Field label="Notes">plain text</Field>)
    expect(getByText('plain text')).toBeTruthy()
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. The field wrapper
// carried `data-[disabled]:pointer-events-none`, and pointer events are inherited, so the input
// inside it was pointer-transparent too: the cursor of whatever lay beneath showed. The wrapper
// now carries `data-[disabled]:cursor-not-allowed` and takes the pointer; the native `disabled`
// attribute stops the typing, and the input keeps its own `disabled:cursor-not-allowed` because a
// browser gives an input its own cursor and ignores its parent's.
describe('a disabled Input shows the not-allowed cursor', () => {
  const disabled = () => setup(<Input label="Weight" disabled />)

  it('the wrapper carries the cursor for data-disabled and no own pointer-events-none', () => {
    const { getByRole } = disabled()
    const wrapper = getByRole('textbox').parentElement
    expectNotAllowedCursor(classList(wrapper), 'data-[disabled]:cursor-not-allowed', 'wrapper')
  })

  it('the input carries the cursor for disabled and no own pointer-events-none', () => {
    const { getByRole } = disabled()
    expectNotAllowedCursor(classList(getByRole('textbox')), 'disabled:cursor-not-allowed', 'input')
  })

  it('a pointer over the wrapper, the leading icon, the trailing text or the input shows not-allowed', () => {
    const { getByRole } = setup(
      <Input label="Weight" disabled leadingLabel="$" trailing="oz" defaultValue="12" />
    )
    expectNotAllowedEverywhere(getByRole('textbox').parentElement!, 'disabled Input')
  })

  it('nothing on a disabled Input changes on hover', () => {
    const { getByRole } = disabled()
    expectNoHoverLook(classList(getByRole('textbox').parentElement), 'wrapper')
    expectNoHoverLook(classList(getByRole('textbox')), 'input')
  })

  // A slot holds the caller's node, and a Button there (ValidatedField's Show password) has a
  // cursor of its own. The slot switches its pointer events off while the wrapper is disabled, so
  // the pointer lands on the wrapper and shows its not-allowed. One slot at a time, so each slot's
  // own class is what the test reads.
  it.each(['leading', 'leadingLabel', 'trailing'] as const)(
    'a pointer over a Button in the %s slot shows not-allowed',
    (slot) => {
      const control = (
        <Button variant="tertiary" size="xs">
          Max
        </Button>
      )
      const { getByRole } = setup(<Input label="Weight" disabled {...{ [slot]: control }} />)
      expectNotAllowedEverywhere(getByRole('textbox').parentElement!, `button in ${slot}`)
    }
  )

  // Disabled wins over read-only: the read-only cursor is the plain arrow of a field that can be
  // read but not changed, and a disabled field can be neither.
  it('a field both disabled and read-only shows not-allowed on its wrapper and its input', () => {
    const { getByRole } = setup(
      <Input label="Weight" disabled readOnly defaultValue="12" trailing="oz" />
    )
    expectNotAllowedEverywhere(getByRole('textbox').parentElement!, 'disabled read-only Input')
  })

  it('a read-only field that is not disabled keeps the default cursor on its wrapper', () => {
    const { getByRole } = setup(<Input label="Weight" readOnly defaultValue="12" />)
    const wrapper = getByRole('textbox').parentElement!
    expect(shownCursor(wrapper, wrapper)).toBe('cursor-default')
  })
})

// The native `disabled` attribute stops a click, focus and typing, and React drops the click
// handler. It does not stop a pointer-down: with pointer events back on, `onPointerDown` would
// reach the handler of whatever wraps the input, as a Radix trigger does. So a disabled input
// passes no onPointerDown, as the Button does.
describe('a disabled Input does nothing', () => {
  it('passes no pointer-down to a wrapper, and an enabled one does', () => {
    const onPointerDown = vi.fn()
    const { getByRole, rerender } = setup(
      <Input label="Weight" disabled onPointerDown={onPointerDown} />
    )
    fireEvent.pointerDown(getByRole('textbox'), { button: 0 })
    expect(onPointerDown).not.toHaveBeenCalled()
    rerender(<Input label="Weight" onPointerDown={onPointerDown} />)
    fireEvent.pointerDown(getByRole('textbox'), { button: 0 })
    expect(onPointerDown).toHaveBeenCalledTimes(1)
  })

  it('a click and a key press reach no handler and change no value', async () => {
    const handlers = {
      onClick: vi.fn(),
      onKeyDown: vi.fn(),
      onChange: vi.fn(),
      onFocus: vi.fn(),
    }
    const { user, getByRole } = setup(
      <Input label="Weight" disabled defaultValue="12" {...handlers} />
    )
    const box = getByRole('textbox') as HTMLInputElement
    await user.click(box)
    await user.tab()
    await user.keyboard('abc{Enter}')
    expect(box.value).toBe('12')
    expect(document.activeElement).not.toBe(box)
    expect(handlers.onClick).not.toHaveBeenCalled()
    expect(handlers.onKeyDown).not.toHaveBeenCalled()
    expect(handlers.onChange).not.toHaveBeenCalled()
    expect(handlers.onFocus).not.toHaveBeenCalled()
  })

  // Button's answer, kept for every disabled control: the click does not reach a clickable parent.
  // The field wrapper is a div with no `disabled` attribute, and its padding takes the pointer.
  it('a click on the disabled field wrapper itself does not reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, getByRole } = setup(
      <div onClick={onParent}>
        <Input label="Weight" disabled />
      </div>
    )
    await user.click(getByRole('textbox').parentElement!)
    expect(onParent).not.toHaveBeenCalled()
  })

  it('an enabled field still lets a click on its wrapper reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, getByRole } = setup(
      <div onClick={onParent}>
        <Input label="Weight" />
      </div>
    )
    await user.click(getByRole('textbox').parentElement!)
    expect(onParent).toHaveBeenCalledTimes(1)
  })
})
