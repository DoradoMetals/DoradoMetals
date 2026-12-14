import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as React from 'react'

import { Switch } from './Switch'
import { expectNoAxeViolations } from '../test/axe'
import { expectNoHoverLook, expectNotAllowedCursor } from '../test/disabledClasses'

describe('Switch', () => {
  it('is a real switch that toggles, and axe finds nothing', async () => {
    const onCheckedChange = vi.fn()
    const { getByRole, container } = render(
      <Switch aria-label="Email notifications" onCheckedChange={onCheckedChange} />
    )
    const sw = getByRole('switch', { name: 'Email notifications' })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(sw)
    expect(onCheckedChange).toHaveBeenCalledWith(true)
    await expectNoAxeViolations(container)
  })

  it('unchecked hover escalates to border-strong and accent, same as checkbox/radio (17:14, 2026-10-10)', () => {
    const { getByRole } = render(<Switch aria-label="x" />)
    const sw = getByRole('switch')
    expect(sw.className).toContain('data-[state=unchecked]:hover:border-border-strong')
    expect(sw.className).toContain('data-[state=unchecked]:hover:bg-accent')
  })

  it('disabled unchecked thumb is border-strong, not muted-foreground (17:14, 2026-10-10)', () => {
    const { getByRole } = render(<Switch aria-label="x" disabled />)
    const thumb = getByRole('switch').querySelector('span') as HTMLElement
    expect(thumb.className).toContain('group-disabled:data-[state=unchecked]:bg-border-strong')
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. A disabled Switch
// already carries `disabled:cursor-not-allowed`. It also carried hover classes a disabled switch
// did not shed: unchecked, the track's ground and border and the thumb's colour (`group-hover:`,
// which follows the track); checked, the opacity, which `data-[state=checked]:hover:` lifts from
// 0.5 to 0.85. A disabled control does not change on hover.
describe('a disabled Switch shows the not-allowed cursor and keeps its look on hover', () => {
  const states = [
    ['unchecked', {}],
    ['checked', { defaultChecked: true }],
  ] as const

  it.each(states)(
    '%s: carries disabled:cursor-not-allowed and no own pointer-events-none',
    (_name, props) => {
      const { getByRole } = render(<Switch aria-label="x" disabled {...props} />)
      expectNotAllowedCursor(
        Array.from(getByRole('switch').classList),
        'disabled:cursor-not-allowed',
        'switch'
      )
    }
  )

  it.each(states)('%s: neither the track nor the thumb changes on hover', (_name, props) => {
    const { getByRole } = render(<Switch aria-label="x" disabled {...props} />)
    const track = getByRole('switch')
    expectNoHoverLook(Array.from(track.classList), 'track')
    expectNoHoverLook(Array.from(track.querySelector('span')!.classList), 'thumb')
  })

  // The exact tokens: a guard turned inside out (`disabled:data-[state=unchecked]:hover:bg-accent`,
  // `group-disabled:…:group-hover:bg-subtle`) also ends in the same hover.
  it('an enabled switch still lights on hover, track and thumb', () => {
    const { getByRole } = render(<Switch aria-label="x" />)
    const track = getByRole('switch')
    expect(Array.from(track.classList)).toContain('enabled:data-[state=unchecked]:hover:bg-accent')
    expect(Array.from(track.classList)).toContain(
      'enabled:data-[state=unchecked]:hover:border-border-strong'
    )
    expect(Array.from(track.querySelector('span')!.classList)).toContain(
      'group-enabled:data-[state=unchecked]:group-hover:bg-subtle'
    )
  })

  it('a pointer press, a click and a key press change nothing and report nothing', async () => {
    const onCheckedChange = vi.fn()
    const user = userEvent.setup()
    const { getByRole } = render(
      <Switch aria-label="x" disabled onCheckedChange={onCheckedChange} />
    )
    const track = getByRole('switch')
    await user.pointer({ keys: '[MouseLeft>]', target: track })
    await user.pointer({ keys: '[/MouseLeft]', target: track })
    await user.click(track)
    await user.tab()
    await user.keyboard('{ }{Enter}')
    expect(onCheckedChange).not.toHaveBeenCalled()
    expect(track.getAttribute('aria-checked')).toBe('false')
  })
})
