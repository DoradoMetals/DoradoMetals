import { describe, expect, it, vi } from 'vitest'
import * as React from 'react'

import { Multiselect, type MultiselectItem, type MultiselectProps } from './Multiselect'
import { classList, setup } from '../test/render'
import { expectNoAxeViolations } from '../test/axe'
import {
  expectNoHoverLook,
  expectNotAllowedCursor,
  expectNotAllowedEverywhere,
} from '../test/disabledClasses'

const items: MultiselectItem[] = [
  { value: 'open', label: 'Open' },
  { value: 'paid', label: 'Paid' },
  { value: 'void', label: 'Void', disabled: true },
  { value: 'held', label: <em>Held</em> },
]

function Harness(props: Partial<MultiselectProps>) {
  const [value, setValue] = React.useState<string[]>(props.value ?? [])
  return (
    <div>
      <p>Outside</p>
      <Multiselect
        label="Status"
        placeholder="All statuses"
        items={items}
        {...props}
        value={value}
        onValueChange={setValue}
      />
    </div>
  )
}

const states: [string, Partial<MultiselectProps>][] = [
  ['default', {}],
  ['some chosen', { value: ['open'] }],
  ['no count', { value: ['open'], showCount: false }],
  ['disabled', { disabled: true }],
  ['loading', { loading: true }],
  ['no label', { label: undefined }],
  ['no items', { items: [] }],
]

describe('Multiselect state matrix', () => {
  it.each(states)('%s renders and axe finds nothing', async (_name, props) => {
    const { container } = setup(
      <Multiselect
        label="Status"
        placeholder="All statuses"
        items={items}
        value={[]}
        onValueChange={() => {}}
        {...props}
      />
    )
    expect(container.querySelector('button')).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('the open panel passes axe', async () => {
    const { user, getByRole, container } = setup(<Harness />)
    await user.click(getByRole('button', { name: /Status/ }))
    await expectNoAxeViolations(container)
  })

  it('the default trigger keeps its class list', () => {
    const { container } = setup(
      <Multiselect placeholder="All statuses" items={items} value={[]} onValueChange={() => {}} />
    )
    expect(classList(container.querySelector('button'))).toMatchInlineSnapshot(`
      [
        "aria-[invalid=true]:border-destructive",
        "bg-card",
        "border",
        "border-border",
        "cursor-pointer",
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
        "text-left",
        "transition-colors",
        "w-full",
      ]
    `)
  })
})

describe('Multiselect behaviour', () => {
  it('controlled: the value prop wins and each toggle reports the next list', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole } = setup(
      <Multiselect
        label="Status"
        placeholder="All statuses"
        items={items}
        value={['open']}
        onValueChange={onValueChange}
      />
    )
    await user.click(getByRole('button', { name: /Status/ }))
    await user.click(getByRole('checkbox', { name: 'Paid' }))
    expect(onValueChange).toHaveBeenLastCalledWith(['open', 'paid'])
    expect(getByRole('checkbox', { name: 'Paid' }).getAttribute('data-state')).toBe('unchecked')
    await user.click(getByRole('checkbox', { name: 'Open' }))
    expect(onValueChange).toHaveBeenLastCalledWith([])
  })

  it('Select all takes every enabled item, goes indeterminate on some, and Clear empties', async () => {
    const { user, getByRole, getByText } = setup(<Harness />)
    await user.click(getByRole('button', { name: /Status/ }))
    const all = getByRole('checkbox', { name: 'Select all' })
    await user.click(getByRole('checkbox', { name: 'Open' }))
    expect(all.getAttribute('data-state')).toBe('indeterminate')
    expect(getByText('1 selected')).toBeTruthy()
    await user.click(all)
    expect(all.getAttribute('data-state')).toBe('checked')
    expect(getByText('3 selected')).toBeTruthy()
    expect(getByRole('checkbox', { name: 'Void' }).getAttribute('data-state')).toBe('unchecked')
    await user.click(all)
    expect(all.getAttribute('data-state')).toBe('unchecked')
    await user.click(getByRole('checkbox', { name: 'Paid' }))
    await user.click(getByRole('button', { name: 'Clear' }))
    expect(getByRole('checkbox', { name: 'Paid' }).getAttribute('data-state')).toBe('unchecked')
  })

  it('an item with a non-text label is named by its value', async () => {
    const { user, getByRole } = setup(<Harness />)
    await user.click(getByRole('button', { name: /Status/ }))
    expect(getByRole('checkbox', { name: 'held' })).toBeTruthy()
  })

  it('keyboard: Enter opens on Select all, arrows rove, Home and End jump, Space toggles, Escape closes to the trigger', async () => {
    const { user, getByRole, queryByRole } = setup(<Harness />)
    await user.tab()
    const trigger = getByRole('button', { name: /Status/ })
    expect(document.activeElement).toBe(trigger)
    await user.keyboard('{Enter}')
    expect(document.activeElement).toBe(getByRole('checkbox', { name: 'Select all' }))
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(getByRole('checkbox', { name: 'Open' }))
    await user.keyboard(' ')
    expect(getByRole('checkbox', { name: 'Open' }).getAttribute('data-state')).toBe('checked')
    await user.keyboard('{End}')
    expect(document.activeElement).toBe(getByRole('checkbox', { name: 'held' }))
    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(getByRole('checkbox', { name: 'Select all' }))
    await user.keyboard('{Escape}')
    expect(queryByRole('group')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('a click outside closes the panel; the trigger toggles it', async () => {
    const { user, getByRole, queryByRole } = setup(<Harness />)
    const trigger = getByRole('button', { name: /Status/ })
    await user.click(trigger)
    expect(getByRole('group')).toBeTruthy()
    await user.click(getByRole('paragraph'))
    expect(queryByRole('group')).toBeNull()
    await user.click(trigger)
    await user.click(trigger)
    expect(queryByRole('group')).toBeNull()
  })

  it('loading and disabled never open the panel', async () => {
    const { user, getByRole, queryByRole, rerender } = setup(<Harness loading />)
    await user.click(getByRole('button', { name: /Status/ }))
    expect(queryByRole('group')).toBeNull()
    expect(getByRole('button', { name: /Status/ }).getAttribute('aria-busy')).toBe('true')
    rerender(<Harness disabled />)
    await user.click(getByRole('button', { name: /Status/ }))
    expect(queryByRole('group')).toBeNull()
  })

  it('with every item disabled, Select all stays unchecked', async () => {
    const { user, getByRole } = setup(
      <Harness items={[{ value: 'a', label: 'A', disabled: true }]} />
    )
    await user.click(getByRole('button', { name: /Status/ }))
    expect(getByRole('checkbox', { name: 'Select all' }).getAttribute('data-state')).toBe(
      'unchecked'
    )
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. The trigger is a
// native button with the `disabled` attribute and the Field chassis; it carried `cursor-pointer`
// and `disabled:pointer-events-none`, so a disabled trigger showed whatever lay beneath it. A
// disabled ITEM in the open panel is a disabled checkbox inside a label that kept `cursor-pointer`:
// the checkbox said not-allowed and the words beside it said pointer.
describe('a disabled Multiselect shows the not-allowed cursor', () => {
  const trigger = (getByRole: (role: string, options: { name: RegExp }) => HTMLElement) =>
    getByRole('button', { name: /Status/ })

  it('the disabled trigger carries the cursor for disabled and for data-disabled', () => {
    const { getByRole } = setup(<Harness disabled />)
    expectNotAllowedCursor(classList(trigger(getByRole)), 'disabled:cursor-not-allowed', 'trigger')
    expectNotAllowedCursor(
      classList(trigger(getByRole)),
      'data-[disabled]:cursor-not-allowed',
      'trigger'
    )
  })

  it('the enabled trigger still shows the pointer', () => {
    const { getByRole } = setup(<Harness />)
    expect(classList(trigger(getByRole))).toContain('cursor-pointer')
  })

  it('the disabled trigger does not change on hover', () => {
    const { getByRole } = setup(<Harness disabled />)
    expectNoHoverLook(classList(trigger(getByRole)), 'trigger')
  })

  it('every part of a disabled item shows not-allowed, the label as well as the checkbox', async () => {
    const { user, getByRole } = setup(<Harness />)
    await user.click(trigger(getByRole))
    const label = getByRole('checkbox', { name: 'Void' }).closest('label')!
    expectNotAllowedEverywhere(label, 'disabled item')
  })

  it('an enabled item keeps the pointer', async () => {
    const { user, getByRole } = setup(<Harness />)
    await user.click(trigger(getByRole))
    expect(classList(getByRole('checkbox', { name: 'Paid' }).closest('label'))).toContain(
      'cursor-pointer'
    )
  })
})

// A disabled trigger and a disabled item take the pointer now, and each still does nothing.
describe('a disabled Multiselect does nothing', () => {
  it('a pointer press, a click and the open keys leave the panel closed', async () => {
    const { user, getByRole, queryByRole } = setup(<Harness disabled />)
    const button = getByRole('button', { name: /Status/ })
    await user.pointer({ keys: '[MouseLeft>]', target: button })
    await user.pointer({ keys: '[/MouseLeft]', target: button })
    await user.click(button)
    await user.tab()
    await user.keyboard('{Enter}{ }{ArrowDown}')
    expect(queryByRole('group')).toBeNull()
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).not.toBe(button)
  })

  it('a click on a disabled item, on its label or on its box, changes nothing', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole, getByText } = setup(
      <Multiselect
        label="Status"
        placeholder="All statuses"
        items={items}
        value={[]}
        onValueChange={onValueChange}
      />
    )
    await user.click(getByRole('button', { name: /Status/ }))
    await user.click(getByText('Void'))
    await user.click(getByRole('checkbox', { name: 'Void' }))
    expect(onValueChange).not.toHaveBeenCalled()
    expect(getByRole('checkbox', { name: 'Void' }).getAttribute('data-state')).toBe('unchecked')
  })
})
