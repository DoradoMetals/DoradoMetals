import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent } from '@testing-library/react'
import * as React from 'react'
import { Search } from '@dorado/icons'

import { Autocomplete, type AutocompleteItem, type AutocompleteProps } from './Autocomplete'
import { Button } from '../button/Button'
import { classList, setup, useUserFakeTimers } from '../test/render'
import { expectNoAxeViolations } from '../test/axe'
import {
  expectNoHoverLook,
  expectNotAllowedCursor,
  expectNotAllowedEverywhere,
} from '../test/disabledClasses'

const all: AutocompleteItem[] = [
  { id: '1', textValue: 'Gold' },
  { id: '2', textValue: 'Silver', label: <b>Silver</b> },
  { id: '3', textValue: 'Platinum' },
]

function Harness(props: Partial<AutocompleteProps>) {
  const [value, setValue] = React.useState('')
  const items = all.filter((item) => item.textValue.toLowerCase().includes(value.toLowerCase()))
  return (
    <Autocomplete
      label="Metal"
      value={value}
      onValueChange={setValue}
      items={items}
      onSelect={(item) => setValue(item.textValue)}
      empty="No metal matches"
      {...props}
    />
  )
}

describe('Autocomplete state matrix', () => {
  it.each([
    ['default', {}],
    ['disabled', { disabled: true }],
    ['leading and trailing', { leading: <Search aria-hidden />, trailing: 'ozt' }],
    ['no label', { label: undefined, inputProps: { 'aria-label': 'Metal' } }],
    ['placeholder', { placeholder: 'Find a metal' }],
  ])('%s renders and axe finds nothing', async (_name, props) => {
    const { container, getByRole } = setup(<Harness {...props} />)
    expect(getByRole('combobox')).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('the open list passes axe', async () => {
    const { user, container, getByRole } = setup(<Harness />)
    await user.click(getByRole('combobox'))
    expect(getByRole('listbox')).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('the default control keeps its class list', () => {
    const { getByRole } = setup(<Harness />)
    expect(classList(getByRole('combobox').parentElement)).toMatchInlineSnapshot(`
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

describe('Autocomplete behaviour', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('types to filter, clears to show all, and picks with a click', async () => {
    const { user, getByRole, getAllByRole } = setup(<Harness />)
    const box = getByRole('combobox') as HTMLInputElement
    await user.type(box, 'pl')
    expect(getAllByRole('option').map((o) => o.textContent)).toEqual(['Platinum'])
    await user.clear(box)
    expect(getAllByRole('option')).toHaveLength(3)
    await user.click(getByRole('option', { name: 'Silver' }))
    expect(box.value).toBe('Silver')
    expect(document.activeElement).toBe(box)
  })

  it('controlled: the value prop wins and every key reports', async () => {
    const onValueChange = vi.fn()
    const { user, getByRole } = setup(
      <Autocomplete
        label="Metal"
        value="Go"
        onValueChange={onValueChange}
        items={all}
        onSelect={() => {}}
      />
    )
    await user.type(getByRole('combobox'), 'l')
    expect(onValueChange).toHaveBeenCalledWith('Gol')
    expect((getByRole('combobox') as HTMLInputElement).value).toBe('Go')
  })

  it('keyboard: ArrowDown reopens after Escape, ArrowUp stops at the top, End and Home jump, Enter picks', async () => {
    const onSelect = vi.fn()
    const { user, getByRole, queryByRole } = setup(<Harness onSelect={onSelect} />)
    await user.tab()
    const box = getByRole('combobox')
    expect(getByRole('listbox')).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(queryByRole('listbox')).toBeNull()
    await user.keyboard('{ArrowDown}')
    expect(getByRole('listbox')).toBeTruthy()
    await user.keyboard('{ArrowUp}')
    expect(box.getAttribute('aria-activedescendant')).toMatch(/opt-1$/)
    await user.keyboard('{End}')
    expect(box.getAttribute('aria-activedescendant')).toMatch(/opt-3$/)
    await user.keyboard('{ArrowDown}')
    expect(box.getAttribute('aria-activedescendant')).toMatch(/opt-3$/)
    await user.keyboard('{Home}{ArrowDown}{Enter}')
    expect(onSelect).toHaveBeenCalledWith(all[1])
    expect(queryByRole('listbox')).toBeNull()
  })

  it('hovering an option makes it active', async () => {
    const { user, getByRole } = setup(<Harness />)
    await user.click(getByRole('combobox'))
    await user.hover(getByRole('option', { name: 'Platinum' }))
    expect(getByRole('option', { name: 'Platinum' }).getAttribute('aria-selected')).toBe('true')
  })

  it('no match shows the empty line, and Escape closes it', async () => {
    const { user, getByRole, getByText, queryByText } = setup(<Harness />)
    await user.type(getByRole('combobox'), 'zz')
    expect(getByText('No metal matches')).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(queryByText('No metal matches')).toBeNull()
  })

  it('Enter with nothing shown does nothing; blur closes; caller key and blur handlers compose', async () => {
    const onSelect = vi.fn()
    const onKeyDown = vi.fn()
    const onBlur = vi.fn()
    const { user, getByRole, queryByRole } = setup(
      <>
        <Harness onSelect={onSelect} items={[]} inputProps={{ onKeyDown, onBlur }} />
        <button type="button">Next</button>
      </>
    )
    await user.click(getByRole('combobox'))
    await user.keyboard('{Enter}')
    expect(onSelect).not.toHaveBeenCalled()
    expect(onKeyDown).toHaveBeenCalled()
    await user.tab()
    expect(onBlur).toHaveBeenCalled()
    expect(queryByRole('listbox')).toBeNull()
  })

  it('disabled never opens', async () => {
    const { user, getByRole, queryByRole } = setup(<Harness disabled />)
    await user.click(getByRole('combobox'))
    expect(queryByRole('listbox')).toBeNull()
  })

  it('unmounting while the announcement is still debouncing logs nothing', async () => {
    useUserFakeTimers()
    const { user, getByRole, unmount } = setup(<Harness />, { fakeTimers: true })
    await user.type(getByRole('combobox'), 'g')
    unmount()
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('the announcement settles after the debounce', async () => {
    useUserFakeTimers()
    const { user, getByRole } = setup(<Harness />, { fakeTimers: true })
    await user.type(getByRole('combobox'), 'v')
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(getByRole('status').textContent).toBe('1 matching')
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. The wrapper
// carried `data-[disabled]:pointer-events-none`; the input inside it carried no cursor at all.
// A browser gives an input its own cursor and ignores its parent's, so with pointer events back on
// the wrapper alone would still leave the input showing the I-beam. Both carry the cursor.
describe('a disabled Autocomplete shows the not-allowed cursor', () => {
  it('the wrapper carries the cursor for data-disabled and no own pointer-events-none', () => {
    const { getByRole } = setup(<Harness disabled />)
    expectNotAllowedCursor(
      classList(getByRole('combobox').parentElement),
      'data-[disabled]:cursor-not-allowed',
      'wrapper'
    )
  })

  it('the input carries the cursor for disabled and no own pointer-events-none', () => {
    const { getByRole } = setup(<Harness disabled />)
    expectNotAllowedCursor(classList(getByRole('combobox')), 'disabled:cursor-not-allowed', 'input')
  })

  it('a pointer over the wrapper, the leading icon, the trailing text or the input shows not-allowed', () => {
    const { getByRole } = setup(
      <Harness disabled leading={<Search aria-hidden />} trailing="ozt" />
    )
    expectNotAllowedEverywhere(getByRole('combobox').parentElement!, 'disabled Autocomplete')
  })

  it('nothing on a disabled Autocomplete changes on hover', () => {
    const { getByRole } = setup(<Harness disabled />)
    expectNoHoverLook(classList(getByRole('combobox').parentElement), 'wrapper')
    expectNoHoverLook(classList(getByRole('combobox')), 'input')
  })

  // A slot holds the caller's node, and a Button there has a cursor of its own. The slot switches
  // its pointer events off while the wrapper is disabled, so the pointer lands on the wrapper. One
  // slot at a time, so each slot's own class is what the test reads.
  it.each(['leading', 'trailing'] as const)(
    'a pointer over a Button in the %s slot shows not-allowed',
    (slot) => {
      const control = (
        <Button variant="tertiary" size="xs">
          Clear
        </Button>
      )
      const { getByRole } = setup(<Harness disabled {...{ [slot]: control }} />)
      expectNotAllowedEverywhere(getByRole('combobox').parentElement!, `button in ${slot}`)
    }
  )
})

// A disabled input takes no click or key, but a browser still sends it a pointer-down once the
// pointer is on, so a disabled Autocomplete hands none to a handler it was given.
describe('a disabled Autocomplete does nothing', () => {
  it('passes no pointer-down to a wrapper, and an enabled one does', () => {
    const onPointerDown = vi.fn()
    const { getByRole, rerender } = setup(<Harness disabled inputProps={{ onPointerDown }} />)
    fireEvent.pointerDown(getByRole('combobox'), { button: 0 })
    expect(onPointerDown).not.toHaveBeenCalled()
    rerender(<Harness inputProps={{ onPointerDown }} />)
    fireEvent.pointerDown(getByRole('combobox'), { button: 0 })
    expect(onPointerDown).toHaveBeenCalledTimes(1)
  })

  it('a click and a key press open nothing, pick nothing and change no value', async () => {
    const onSelect = vi.fn()
    const onValueChange = vi.fn()
    const { user, getByRole, queryByRole } = setup(
      <Harness disabled onSelect={onSelect} onValueChange={onValueChange} />
    )
    const box = getByRole('combobox') as HTMLInputElement
    await user.click(box)
    await user.tab()
    await user.keyboard('gold{ArrowDown}{Enter}')
    expect(queryByRole('listbox')).toBeNull()
    expect(box.value).toBe('')
    expect(onSelect).not.toHaveBeenCalled()
    expect(onValueChange).not.toHaveBeenCalled()
  })

  // Button's answer, kept for every disabled control: the click does not reach a clickable parent.
  // The field wrapper is a div with no `disabled` attribute, and its padding takes the pointer.
  it('a click on the disabled field wrapper itself does not reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, getByRole } = setup(
      <div onClick={onParent}>
        <Harness disabled />
      </div>
    )
    await user.click(getByRole('combobox').parentElement!)
    expect(onParent).not.toHaveBeenCalled()
  })

  it('an enabled field still lets a click on its wrapper reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, getByRole } = setup(
      <div onClick={onParent}>
        <Harness />
      </div>
    )
    await user.click(getByRole('combobox').parentElement!)
    expect(onParent).toHaveBeenCalledTimes(1)
  })
})
