import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import * as React from 'react'

import { TimePicker } from './TimePicker'
import { expectNoAxeViolations } from '../test/axe'
import { expectNoHoverLook, expectShowsNotAllowed } from '../test/disabledClasses'

const groups = [
  {
    label: 'Morning',
    slots: [
      { value: '09:00', label: '9:00 AM' },
      { value: '10:00', label: '10:00 AM', available: false },
    ],
  },
]

describe('TimePicker', () => {
  it('is a radiogroup with the pick checked, and axe finds nothing', async () => {
    const { container } = render(
      <TimePicker groups={groups} value="09:00" onValueChange={() => {}} />
    )
    expect(container.querySelector('[role="radiogroup"]')).toBeTruthy()
    const chosen = container.querySelector('[aria-checked="true"]') as HTMLElement
    expect(chosen.textContent).toContain('9:00 AM')
    await expectNoAxeViolations(container)
  })

  it('unavailable stays visible but disabled - sold out is information', () => {
    const { getByRole } = render(
      <TimePicker groups={groups} value={null} onValueChange={() => {}} />
    )
    const slot = getByRole('radio', { name: /10:00 AM/ }) as HTMLButtonElement
    expect(slot.disabled).toBe(true)
  })

  it('choosing fires with the value', () => {
    const onValueChange = vi.fn()
    const { getByRole } = render(
      <TimePicker groups={groups} value={null} onValueChange={onValueChange} />
    )
    fireEvent.click(getByRole('radio', { name: /9:00 AM/ }))
    expect(onValueChange).toHaveBeenCalledWith('09:00')
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. An unavailable
// slot is a native disabled button that kept `cursor-pointer`, so the one slot that cannot be
// chosen showed the hand. It shows not-allowed, and does not light on hover.
describe('an unavailable TimePicker slot shows the not-allowed cursor', () => {
  it('shows not-allowed, and does not change on hover', () => {
    const { getByRole } = render(
      <TimePicker groups={groups} value={null} onValueChange={() => {}} />
    )
    const slot = getByRole('radio', { name: /10:00 AM/ })
    expectShowsNotAllowed(slot, 'unavailable slot')
    expectNoHoverLook(Array.from(slot.classList), 'unavailable slot')
  })

  it('an available slot keeps the pointer and the hover', () => {
    const { getByRole } = render(
      <TimePicker groups={groups} value={null} onValueChange={() => {}} />
    )
    const tokens = Array.from(getByRole('radio', { name: /9:00 AM/ }).classList)
    expect(tokens).toContain('cursor-pointer')
    // The exact token: an available slot carries the bare hover, an unavailable one none.
    expect(tokens).toContain('hover:bg-accent')
  })

  it('a click on an unavailable slot chooses nothing', () => {
    const onValueChange = vi.fn()
    const { getByRole } = render(
      <TimePicker groups={groups} value={null} onValueChange={onValueChange} />
    )
    fireEvent.click(getByRole('radio', { name: /10:00 AM/ }))
    expect(onValueChange).not.toHaveBeenCalled()
  })
})
