import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as React from 'react'

import { Checkbox } from './Checkbox'
import { expectNoAxeViolations } from '../test/axe'
import { expectNoHoverLook, expectNotAllowedCursor } from '../test/disabledClasses'

describe('Checkbox', () => {
  it('is a real checkbox that toggles, and axe finds nothing', async () => {
    const onCheckedChange = vi.fn()
    const { getByRole, container } = render(
      <Checkbox aria-label="Accept terms" onCheckedChange={onCheckedChange} />
    )
    const box = getByRole('checkbox', { name: 'Accept terms' })
    expect(box.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(box)
    expect(onCheckedChange).toHaveBeenCalledWith(true)
    await expectNoAxeViolations(container)
  })

  it('disabled is real', () => {
    const { getByRole } = render(<Checkbox aria-label="x" disabled />)
    expect((getByRole('checkbox') as HTMLButtonElement).disabled).toBe(true)
  })

  it("rest state matches the drawing's own border and fill, not the input's", () => {
    const { getByRole } = render(<Checkbox aria-label="x" />)
    const box = getByRole('checkbox')
    expect(box.className).toMatch(/\bborder-border\b/)
    expect(box.className).toMatch(/\bbg-card\b/)
    expect(box.className).not.toMatch(/border-input/)
  })

  it('disabled unchecked keeps its own surface and fades to 50% (15:16, 2026-09-05)', () => {
    const { getByRole } = render(<Checkbox aria-label="x" disabled />)
    const box = getByRole('checkbox')
    expect(box.className).toContain('bg-card')
    expect(box.className).toMatch(/disabled:opacity-50/)
    expect(box.className).not.toMatch(/disabled:data-\[state=unchecked\]:bg-muted/)
  })

  it('disabled checked is a flat border-strong fill with a legible glyph', () => {
    const { getByRole } = render(
      <Checkbox aria-label="x" checked disabled onCheckedChange={() => {}} />
    )
    const box = getByRole('checkbox')
    expect(box.className).toMatch(/disabled:data-\[state=checked\]:bg-border-strong/)
    expect(box.className).toMatch(/disabled:data-\[state=checked\]:text-muted-foreground/)
  })
})

// Jacob, 2026-12-13: ticking a lot's checkbox moved the Lots row about 1 px. Measured in Chromium
// (a Lots card with the real classes): ticking "Select all" shrank the header row from 29.39 to
// 27.39 px and pulled the table up by 2 px, and ticking one row's box moved the box itself by
// 0.5 px. With the check mark taken out of flow nothing moved at all. The cause: the box is an
// inline-block <button>. Unticked it has no in-flow content, so its baseline is its bottom edge;
// ticked, Radix mounts the Indicator inside it as a flex item and the baseline becomes the
// glyph's. The line box of the cell around it (and the inline-flex span in a table head) changes
// height with it. An absolutely positioned mark never takes part in that layout.
describe('Checkbox does not move what is around it when it is ticked', () => {
  const ticked = () => {
    const view = render(<Checkbox aria-label="x" checked onCheckedChange={() => {}} />)
    const box = view.getByRole('checkbox')
    view.unmount()
    return box
  }

  it('the check mark is out of flow, absolutely positioned inside the box', () => {
    const mark = ticked().firstElementChild as HTMLElement
    expect(mark.getAttribute('data-state')).toBe('checked')
    expect(mark.classList.contains('absolute')).toBe(true)
  })

  it('the box is the positioning parent, with a fixed size, ticked or not', () => {
    const on = ticked()
    expect(on.classList.contains('relative')).toBe(true)
    expect(on.classList.contains('size-4')).toBe(true)
  })

  it('the box carries the same classes ticked and unticked; only data-state and aria-checked move', () => {
    const view = render(<Checkbox aria-label="y" onCheckedChange={() => {}} />)
    const off = view.getByRole('checkbox')
    view.unmount()
    const on = ticked()
    expect(on.className).toBe(off.className)
    expect(off.getAttribute('aria-checked')).toBe('false')
    expect(on.getAttribute('aria-checked')).toBe('true')
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. A disabled
// Checkbox already carries `disabled:cursor-not-allowed`. It also carried hover classes that a
// disabled box did not shed: unchecked, the border goes to border-strong and the ground to accent;
// checked, the opacity goes from 0.5 to 0.85, because `data-[state=checked]:hover:` is more
// specific than the bare `disabled:opacity-50`. A disabled control does not change on hover.
describe('a disabled Checkbox shows the not-allowed cursor and keeps its look on hover', () => {
  const states = [
    ['unchecked', {}],
    ['checked', { checked: true, onCheckedChange: () => {} }],
  ] as const

  it.each(states)(
    '%s: carries disabled:cursor-not-allowed and no own pointer-events-none',
    (_name, props) => {
      const { getByRole } = render(<Checkbox aria-label="x" disabled {...props} />)
      expectNotAllowedCursor(
        Array.from(getByRole('checkbox').classList),
        'disabled:cursor-not-allowed',
        'checkbox'
      )
    }
  )

  it.each(states)('%s: does not change on hover', (_name, props) => {
    const { getByRole } = render(<Checkbox aria-label="x" disabled {...props} />)
    expectNoHoverLook(Array.from(getByRole('checkbox').classList), 'checkbox')
  })

  // The exact tokens: a guard turned inside out (`disabled:data-[state=unchecked]:hover:bg-accent`)
  // also ends in `hover:bg-accent`.
  it('an enabled checkbox still lights on hover, unchecked and checked', () => {
    const unchecked = render(<Checkbox aria-label="x" />)
    const box = Array.from(unchecked.getByRole('checkbox').classList)
    expect(box).toContain('enabled:data-[state=unchecked]:hover:bg-accent')
    expect(box).toContain('enabled:data-[state=unchecked]:hover:border-border-strong')
    unchecked.unmount()
    const checked = render(<Checkbox aria-label="x" checked onCheckedChange={() => {}} />)
    expect(Array.from(checked.getByRole('checkbox').classList)).toContain(
      'enabled:data-[state=checked]:hover:opacity-85'
    )
  })

  it('a pointer press, a click and a key press change nothing and report nothing', async () => {
    const onCheckedChange = vi.fn()
    const user = userEvent.setup()
    const { getByRole } = render(
      <Checkbox aria-label="x" disabled onCheckedChange={onCheckedChange} />
    )
    const box = getByRole('checkbox')
    await user.pointer({ keys: '[MouseLeft>]', target: box })
    await user.pointer({ keys: '[/MouseLeft]', target: box })
    await user.click(box)
    await user.tab()
    await user.keyboard('{ }{Enter}')
    expect(onCheckedChange).not.toHaveBeenCalled()
    expect(box.getAttribute('aria-checked')).toBe('false')
  })
})
