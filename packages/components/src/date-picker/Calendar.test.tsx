import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as React from 'react'

import { Calendar } from './Calendar'
import { expectNoAxeViolations } from '../test/axe'
import { expectNoHoverLook, expectShowsNotAllowed } from '../test/disabledClasses'

describe('Calendar', () => {
  it('renders a grid with labelled prev/next, and axe finds nothing', async () => {
    const { container } = render(<Calendar mode="single" defaultMonth={new Date(2026, 7, 1)} />)
    expect(container.querySelector('[role="grid"]')).toBeTruthy()
    const prev = container.querySelector('button[aria-label*="revious"]')
    const next = container.querySelector('button[aria-label*="ext"]')
    expect(prev).toBeTruthy()
    expect(next).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('a selected day carries aria-selected', () => {
    const { container } = render(
      <Calendar
        mode="single"
        selected={new Date(2026, 7, 15)}
        defaultMonth={new Date(2026, 7, 1)}
      />
    )
    expect(container.querySelector('[aria-selected="true"]')).toBeTruthy()
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. A day that cannot
// be picked (and a month arrow at the end of its range) is a native disabled button that carried
// `cursor-pointer`; the day cell hid the pointer from its button with `[&>button]:pointer-events-none`,
// and both buttons carried `hover:bg-accent`. A disabled day shows not-allowed, takes the pointer
// and does not light on hover.
describe('a disabled day in the Calendar shows the not-allowed cursor', () => {
  const calendar = (onSelect = () => {}) =>
    render(
      <Calendar
        mode="single"
        defaultMonth={new Date(2026, 9, 1)}
        disabled={{ before: new Date(2026, 9, 10) }}
        onSelect={onSelect}
      />
    )
  const day = (container: HTMLElement, label: RegExp) =>
    Array.from(container.querySelectorAll<HTMLButtonElement>('[role="grid"] button')).find((b) =>
      label.test(b.getAttribute('aria-label') ?? '')
    )!

  it('a disabled day is a natively disabled button that shows not-allowed', () => {
    const { container } = calendar()
    const disabled = day(container, /October 5th/)
    expect(disabled.disabled).toBe(true)
    expectShowsNotAllowed(disabled, 'disabled day')
  })

  // The exact token: a guard turned inside out (`disabled:hover:bg-accent`) also ends in
  // `hover:bg-accent`.
  it('a disabled day does not light on hover; an enabled day still does', () => {
    const { container } = calendar()
    expectNoHoverLook(Array.from(day(container, /October 5th/).classList), 'disabled day')
    expect(Array.from(day(container, /October 20th/).classList)).toContain(
      'enabled:hover:bg-accent'
    )
  })

  it('an enabled day keeps the pointer', () => {
    const { container } = calendar()
    expect(Array.from(day(container, /October 20th/).classList)).toContain('cursor-pointer')
  })

  it('a click and a pointer press on a disabled day pick nothing', async () => {
    const onSelect = vi.fn()
    const { container } = calendar(onSelect)
    const user = userEvent.setup()
    const disabled = day(container, /October 5th/)
    await user.pointer({ keys: '[MouseLeft>]', target: disabled })
    await user.pointer({ keys: '[/MouseLeft]', target: disabled })
    await user.click(disabled)
    fireEvent.click(disabled)
    expect(onSelect).not.toHaveBeenCalled()
  })

  // react-day-picker marks a month arrow at the end of its range `aria-disabled` and `tabindex=-1`,
  // not `disabled`: it is a button the attribute does not stop, so only its class can say so.
  it('a month arrow at the end of the range shows not-allowed and does not light on hover', () => {
    const { container } = render(
      <Calendar
        mode="single"
        defaultMonth={new Date(2026, 9, 1)}
        startMonth={new Date(2026, 9, 1)}
        endMonth={new Date(2026, 9, 1)}
      />
    )
    for (const [name, match] of [
      ['previous', 'revious'],
      ['next', 'ext'],
    ]) {
      const arrow = container.querySelector(`button[aria-label*="${match}"]`) as HTMLButtonElement
      expect(arrow.getAttribute('aria-disabled'), name).toBe('true')
      expectShowsNotAllowed(arrow, `${name} month arrow`)
      expectNoHoverLook(Array.from(arrow.classList), `${name} month arrow`)
    }
  })

  // The exact tokens, as the arrows spell their guard today: `aria-disabled:hover:bg-accent`, the
  // guard turned inside out, also ends in `hover:bg-accent`.
  it('an arrow that can be used keeps the pointer and the hover', () => {
    const { container } = render(<Calendar mode="single" defaultMonth={new Date(2026, 9, 1)} />)
    for (const match of ['revious', 'ext']) {
      const arrow = container.querySelector(`button[aria-label*="${match}"]`) as HTMLButtonElement
      expect(arrow.getAttribute('aria-disabled'), match).toBeNull()
      const tokens = Array.from(arrow.classList)
      expect(tokens, match).toContain('cursor-pointer')
      expect(tokens, match).toContain('not-aria-disabled:hover:bg-accent')
      expect(tokens, match).toContain('not-aria-disabled:hover:text-foreground')
    }
  })
})

// A month arrow at the end of the range is a button react-day-picker marks `aria-disabled` only:
// the attribute stops nothing, so a click on it reached a clickable parent. Button's answer, kept
// for every disabled control: the click does not reach a clickable parent, and the month stays.
describe('a disabled month arrow in the Calendar does nothing', () => {
  const bounded = (onParent = () => {}) =>
    render(
      <div onClick={onParent}>
        <Calendar
          mode="single"
          defaultMonth={new Date(2026, 9, 1)}
          startMonth={new Date(2026, 9, 1)}
          endMonth={new Date(2026, 9, 1)}
        />
      </div>
    )
  const arrow = (container: HTMLElement, match: string) =>
    container.querySelector(`button[aria-label*="${match}"]`) as HTMLButtonElement
  const month = (container: HTMLElement) =>
    container.querySelector('[role="grid"]')!.getAttribute('aria-label')

  it('a click on the previous arrow at the first month does not reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { container } = bounded(onParent)
    await userEvent.setup().click(arrow(container, 'revious'))
    expect(onParent).not.toHaveBeenCalled()
  })

  it('a click on the next arrow at the last month does not reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { container } = bounded(onParent)
    await userEvent.setup().click(arrow(container, 'ext'))
    expect(onParent).not.toHaveBeenCalled()
  })

  it('a click on either disabled arrow leaves the month where it was', async () => {
    const { container } = bounded()
    const user = userEvent.setup()
    expect(month(container)).toBe('October 2026')
    await user.click(arrow(container, 'revious'))
    await user.click(arrow(container, 'ext'))
    expect(month(container)).toBe('October 2026')
  })

  it('an arrow that can be used still moves the month, and its click reaches a clickable parent', async () => {
    const onParent = vi.fn()
    const { container } = render(
      <div onClick={onParent}>
        <Calendar mode="single" defaultMonth={new Date(2026, 9, 1)} />
      </div>
    )
    await userEvent.setup().click(arrow(container, 'revious'))
    expect(month(container)).toBe('September 2026')
    expect(onParent).toHaveBeenCalledTimes(1)
  })

  // The arrow stays a plain button with `aria-disabled` and `tabindex=-1`: a native `disabled`
  // would take focus from a keyboard user who pressed Enter on Next up to the last month, and the
  // next Tab would start at the top of the page. The arrow swallows the click itself.
  it('a disabled arrow keeps aria-disabled and carries no native disabled attribute', () => {
    const { container } = bounded()
    for (const [name, match] of [
      ['previous', 'revious'],
      ['next', 'ext'],
    ]) {
      const button = arrow(container, match)
      expect(button.getAttribute('aria-disabled'), name).toBe('true')
      expect(button.hasAttribute('disabled'), name).toBe(false)
      expect(button.disabled, name).toBe(false)
    }
  })

  it('a click on the previous arrow at the first month, with no native disabled, leaves the month and does not reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { container } = bounded(onParent)
    const previous = arrow(container, 'revious')
    expect(previous.hasAttribute('disabled')).toBe(false)
    expect(previous.getAttribute('aria-disabled')).toBe('true')
    await userEvent.setup().click(previous)
    fireEvent.click(previous)
    expect(month(container)).toBe('October 2026')
    expect(onParent).not.toHaveBeenCalled()
  })

  it('a click on the next arrow at the last month, with no native disabled, leaves the month and does not reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { container } = bounded(onParent)
    const next = arrow(container, 'ext')
    expect(next.hasAttribute('disabled')).toBe(false)
    expect(next.getAttribute('aria-disabled')).toBe('true')
    await userEvent.setup().click(next)
    fireEvent.click(next)
    expect(month(container)).toBe('October 2026')
    expect(onParent).not.toHaveBeenCalled()
  })

  it('Enter on the next arrow up to the last month leaves the arrow disabled and still focused', async () => {
    const { container } = render(
      <Calendar
        mode="single"
        defaultMonth={new Date(2026, 9, 1)}
        startMonth={new Date(2026, 9, 1)}
        endMonth={new Date(2026, 11, 1)}
      />
    )
    const user = userEvent.setup()
    arrow(container, 'ext').focus()
    expect(document.activeElement).toBe(arrow(container, 'ext'))
    for (const expected of ['November 2026', 'December 2026']) {
      await user.keyboard('{Enter}')
      expect(month(container)).toBe(expected)
    }
    const next = arrow(container, 'ext')
    expect(next.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(next)
    expect(next.hasAttribute('disabled')).toBe(false)
  })
})

// A selected day keeps the primary ground when it is hovered. The day button lights with
// `enabled:hover:bg-accent` (0,3,0); the selected cell's `[&>button:hover]:bg-primary` is only
// (0,2,1) and loses, so a hovered selected day turned accent. `[&>button:enabled:hover]` is
// (0,3,1) and wins. The exact token is the contract: jsdom computes no specificity.
describe('a hovered selected day in the Calendar stays primary', () => {
  it('the selected cell restores the primary ground with a selector that outweighs the day hover', () => {
    const { container } = render(
      <Calendar
        mode="single"
        selected={new Date(2026, 9, 15)}
        defaultMonth={new Date(2026, 9, 1)}
      />
    )
    const cell = container.querySelector('[aria-selected="true"]')!
    expect(Array.from(cell.querySelector('button')!.classList)).toContain('enabled:hover:bg-accent')
    expect(Array.from(cell.classList)).toContain('[&>button:enabled:hover]:bg-primary')
    expect(Array.from(cell.classList)).not.toContain('[&>button:hover]:bg-primary')
  })
})
