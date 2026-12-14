import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'

import { Select, type SelectItemShape, type SelectProps } from './Select'
import { classList, setup } from '../test/render'
import { expectNoAxeViolations } from '../test/axe'
import { expectNoHoverLook, expectNotAllowedCursor } from '../test/disabledClasses'

const items: SelectItemShape[] = [
  { value: 'gold', label: 'Gold' },
  { value: 'silver', label: 'Silver' },
  { value: 'platinum', label: 'Platinum', disabled: true },
  { value: 'palladium', label: 'Palladium' },
]

const states: [string, Partial<SelectProps>][] = [
  ['default', {}],
  ['labelled', { label: 'Metal' }],
  ['filled', { label: 'Metal', defaultValue: 'silver' }],
  ['disabled', { label: 'Metal', disabled: true }],
  ['invalid with message', { label: 'Metal', invalid: true, message: 'Pick one' }],
  ['required with hint', { label: 'Metal', required: true, message: 'Used for pricing' }],
  ['no items', { label: 'Metal', items: [] }],
]

describe('Select state matrix', () => {
  it.each(states)('%s renders and axe finds nothing', async (_name, props) => {
    const { container, getByRole } = setup(<Select items={items} {...props} />)
    expect(getByRole('combobox')).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('the default trigger keeps its class list', () => {
    const { getByRole } = setup(<Select items={items} />)
    expect(classList(getByRole('combobox'))).toMatchInlineSnapshot(`
      [
        "[&>span]:truncate",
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
        "justify-between",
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

  it('an unlabelled select is named by its placeholder', () => {
    const { getByRole } = setup(<Select items={items} placeholder="Metal" />)
    expect(getByRole('combobox', { name: 'Metal' })).toBeTruthy()
  })
})

describe('Select behaviour', () => {
  it('uncontrolled: picking an option shows it and fires the callback', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole, findByRole } = setup(
      <Select label="Metal" items={items} onValueChange={onValueChange} />
    )
    await user.click(getByRole('combobox', { name: 'Metal' }))
    await user.click(await findByRole('option', { name: 'Silver' }))
    expect(onValueChange).toHaveBeenCalledWith('silver')
    expect(getByRole('combobox').textContent).toContain('Silver')
  })

  it('controlled: the value prop wins and the callback still fires', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole, findByRole } = setup(
      <Select label="Metal" items={items} value="gold" onValueChange={onValueChange} />
    )
    await user.click(getByRole('combobox'))
    await user.click(await findByRole('option', { name: 'Palladium' }))
    expect(onValueChange).toHaveBeenCalledWith('palladium')
    expect(getByRole('combobox').textContent).toContain('Gold')
  })

  it('controlled through state follows each change', async () => {
    function Harness() {
      const [value, setValue] = React.useState('gold')
      return <Select label="Metal" items={items} value={value} onValueChange={setValue} />
    }
    const { user, getByRole, findByRole } = setup(<Harness />)
    await user.click(getByRole('combobox'))
    await user.click(await findByRole('option', { name: 'Silver' }))
    expect(getByRole('combobox').textContent).toContain('Silver')
  })

  it('opens from the keyboard, skips a disabled option, and Enter chooses', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole, queryByRole } = setup(
      <Select label="Metal" items={items} defaultValue="silver" onValueChange={onValueChange} />
    )
    await user.tab()
    expect(getByRole('combobox')).toBe(document.activeElement)
    await user.keyboard('{Enter}')
    expect(getByRole('listbox')).toBeTruthy()
    await user.keyboard('{ArrowDown}{Enter}')
    expect(onValueChange).toHaveBeenCalledWith('palladium')
    expect(queryByRole('listbox')).toBeNull()
  })

  it('Escape closes without choosing and returns focus to the trigger', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole, queryByRole } = setup(
      <Select label="Metal" items={items} onValueChange={onValueChange} />
    )
    await user.click(getByRole('combobox'))
    expect(getByRole('listbox')).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(queryByRole('listbox')).toBeNull()
    expect(onValueChange).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(getByRole('combobox'))
  })

  it('a disabled select does not open', async () => {
    const { user, getByRole, queryByRole } = setup(<Select label="Metal" items={items} disabled />)
    await user.click(getByRole('combobox'))
    expect(queryByRole('listbox')).toBeNull()
  })

  it('a long label stays inside the truncating trigger', () => {
    const long = 'A very long option label '.repeat(10).trim()
    const { getByRole } = setup(
      <Select label="Metal" items={[{ value: 'long', label: long }]} defaultValue="long" />
    )
    expect(getByRole('combobox').className).toContain('[&>span]:truncate')
    expect(getByRole('combobox').textContent).toContain(long)
  })

  it('inside a form, a name posts the chosen value through a hidden native select', () => {
    const { container } = setup(
      <form aria-label="Order">
        <Select label="Metal" items={items} name="metal" defaultValue="gold" />
      </form>
    )
    const native = container.querySelector('select[name="metal"]') as HTMLSelectElement | null
    expect(native?.value).toBe('gold')
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. A disabled
// Select trigger and a disabled option are Radix parts: Radix sets the `disabled` attribute and
// `data-disabled` on the trigger and `data-disabled` on the option, and stops the action itself.
// With `pointer-events-none` gone they take the pointer, so each carries the cursor and none
// changes on hover.
describe('a disabled Select shows the not-allowed cursor', () => {
  it('the disabled trigger carries the cursor for disabled and for data-disabled', () => {
    const { getByRole } = setup(<Select label="Metal" items={items} disabled />)
    const trigger = getByRole('combobox')
    expect(trigger.hasAttribute('data-disabled')).toBe(true)
    expectNotAllowedCursor(classList(trigger), 'disabled:cursor-not-allowed', 'trigger')
    expectNotAllowedCursor(classList(trigger), 'data-[disabled]:cursor-not-allowed', 'trigger')
  })

  it('the disabled trigger does not change on hover', () => {
    const { getByRole } = setup(<Select label="Metal" items={items} disabled />)
    expectNoHoverLook(classList(getByRole('combobox')), 'trigger')
  })

  it('a disabled option carries the cursor for data-disabled and no own pointer-events-none', async () => {
    const { user, getByRole, findByRole } = setup(<Select label="Metal" items={items} />)
    await user.click(getByRole('combobox'))
    const option = await findByRole('option', { name: 'Platinum' })
    expect(option.hasAttribute('data-disabled')).toBe(true)
    expectNotAllowedCursor(classList(option), 'data-[disabled]:cursor-not-allowed', 'option')
  })

  it('a disabled option does not change on hover; an enabled one still lights', async () => {
    const { user, getByRole, findByRole } = setup(<Select label="Metal" items={items} />)
    await user.click(getByRole('combobox'))
    expectNoHoverLook(
      classList(await findByRole('option', { name: 'Platinum' })),
      'disabled option'
    )
    const gold = classList(await findByRole('option', { name: 'Gold' }))
    expect(gold).toContain('not-data-[disabled]:hover:bg-accent')
  })
})

// Radix Select opens on pointer-down and reads only its own `disabled`; a browser delivers
// pointer-down to a disabled button once `pointer-events-none` is gone, so the open must still be
// refused by the part itself.
describe('a disabled Select does nothing', () => {
  it('a pointer press, a click and the open keys leave it closed and choose nothing', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole, queryByRole } = setup(
      <Select label="Metal" items={items} disabled onValueChange={onValueChange} />
    )
    const trigger = getByRole('combobox')
    await user.pointer({ keys: '[MouseLeft>]', target: trigger })
    expect(queryByRole('listbox')).toBeNull()
    await user.pointer({ keys: '[/MouseLeft]', target: trigger })
    await user.click(trigger)
    await user.tab()
    await user.keyboard('{Enter}{ }{ArrowDown}')
    expect(queryByRole('listbox')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).not.toBe(trigger)
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it('a click on a disabled option chooses nothing, leaves the list open and the value as it was', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole, findByRole } = setup(
      <Select label="Metal" items={items} defaultValue="gold" onValueChange={onValueChange} />
    )
    await user.click(getByRole('combobox'))
    await user.click(await findByRole('option', { name: 'Platinum' }))
    expect(onValueChange).not.toHaveBeenCalled()
    expect(getByRole('listbox')).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(getByRole('combobox').textContent).toContain('Gold')
  })
})
