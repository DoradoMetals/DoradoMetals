import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import * as React from 'react'

import { FieldLabel, fieldOption, fieldPanel, fieldTrigger } from './Field'
import { expectNoAxeViolations } from '../test/axe'
import {
  expectNoHoverLook,
  expectNotAllowedCursor,
  expectShowsNotAllowed,
  shownCursor,
} from '../test/disabledClasses'

describe('Field chassis', () => {
  it('trigger wears the card border language and the invalid hook', () => {
    const c = fieldTrigger()
    expect(c).toContain('border-border')
    expect(c).toContain('focus-within:border-primary')
    expect(c).toContain('aria-[invalid=true]:border-destructive')
  })

  it('trigger height rides the control-lg token (44px), not a bare h-11 (2026-10-10)', () => {
    expect(fieldTrigger()).toContain('min-h-(--control-lg)')
  })

  it('trigger and option text bind to size/h5, not size/body (2026-09-04)', () => {
    expect(fieldTrigger()).toContain('text-field')
    expect(fieldOption()).toContain('text-field')
  })

  it('disabled is the normal chrome at 50%, not a muted fill (2026-09-05 convention)', () => {
    const c = fieldTrigger()
    expect(c).toContain('bg-card')
    expect(c).toContain('disabled:opacity-50')
    expect(c).toContain('data-[disabled]:opacity-50')
    expect(c).toContain('disabled:text-foreground-disabled')
    expect(c).toContain('data-[disabled]:text-foreground-disabled')
    expect(c).not.toContain('disabled:bg-muted')
    expect(c).not.toContain('data-[disabled]:bg-muted')
  })

  it('the field value is 16px at Regular - text-h5 alone would carry weight 600', () => {
    expect(fieldTrigger()).toContain('text-field')
  })

  it('panel is the popover surface, option highlights with accent', () => {
    expect(fieldPanel()).toContain('bg-popover')
    expect(fieldOption()).toContain('data-[highlighted]:bg-accent')
  })

  it('FieldLabel labels, and axe finds nothing', async () => {
    const { container, getByText } = render(
      <label>
        <FieldLabel>Amount</FieldLabel>
        <input aria-label="Amount" />
      </label>
    )
    expect(getByText('Amount')).toBeTruthy()
    await expectNoAxeViolations(container)
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. The field trigger
// and the field option are the one chassis behind Input, Select, Multiselect, Autocomplete, the
// Popover trigger and the Chat composer. `pointer-events-none` on it hides the pointer from the
// control, so the cursor of whatever lies beneath showed and no `not-allowed` could apply. The
// trigger carries the cursor for both ways it is disabled (the `disabled` attribute, and Radix's or
// a wrapper's `data-disabled`) and the option for Radix's `data-disabled`.
describe('the Field chassis shows the not-allowed cursor when disabled', () => {
  const tokens = (classes: string) => classes.split(' ')

  it('the trigger carries the cursor for the disabled attribute and for data-disabled', () => {
    expectNotAllowedCursor(tokens(fieldTrigger()), 'disabled:cursor-not-allowed', 'trigger')
    expectNotAllowedCursor(tokens(fieldTrigger()), 'data-[disabled]:cursor-not-allowed', 'trigger')
  })

  it('the option carries the cursor for data-disabled and no pointer-events-none', () => {
    expectNotAllowedCursor(tokens(fieldOption()), 'data-[disabled]:cursor-not-allowed', 'option')
  })

  it('the trigger and the option change nothing on hover while disabled', () => {
    expectNoHoverLook(tokens(fieldTrigger()), 'trigger')
    expectNoHoverLook(tokens(fieldOption()), 'option')
  })

  // The exact tokens: a guard turned inside out (`data-[disabled]:hover:bg-accent`) matches the
  // same loose pattern.
  it('an enabled option still shows the pointer and still lights on hover', () => {
    const option = tokens(fieldOption())
    expect(option).toContain('cursor-pointer')
    expect(option).toContain('not-data-[disabled]:hover:bg-accent')
    expect(option).toContain('not-data-[disabled]:hover:text-foreground')
  })

  // Disabled wins over read-only. `data-[readonly]:cursor-default` sorts after
  // `data-[disabled]:cursor-not-allowed` at the same specificity, so a wrapper both disabled and
  // read-only showed the plain arrow over its padding.
  it('a trigger both disabled and read-only shows not-allowed', () => {
    const { container } = render(<div data-disabled data-readonly className={fieldTrigger()} />)
    expectShowsNotAllowed(container.firstElementChild!, 'disabled read-only trigger')
  })

  it('a read-only trigger that is not disabled keeps the default cursor', () => {
    const { container } = render(<div data-readonly className={fieldTrigger()} />)
    const trigger = container.firstElementChild!
    expect(shownCursor(trigger, trigger)).toBe('cursor-default')
  })

  it('a disabled field is still dimmed and still reads as disabled text', () => {
    const c = tokens(fieldTrigger())
    expect(c).toContain('disabled:opacity-50')
    expect(c).toContain('data-[disabled]:opacity-50')
    expect(tokens(fieldOption())).toContain('data-[disabled]:opacity-50')
  })
})
