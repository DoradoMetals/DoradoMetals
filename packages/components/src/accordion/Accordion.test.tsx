import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import * as React from 'react'

import { Accordion } from './Accordion'
import { expectNoAxeViolations } from '../test/axe'

describe('Accordion', () => {
  it('expands on click with the aria wiring, and axe finds nothing', async () => {
    const { getByRole, container } = render(
      <Accordion label="Shipping">
        <p>Details</p>
      </Accordion>
    )
    const trigger = getByRole('button', { name: /Shipping/ })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(trigger.getAttribute('aria-controls')).toBeTruthy()
    await expectNoAxeViolations(container)
  })

  it('UNMOUNTED - collapsed means gone, not hidden', () => {
    const { queryByText } = render(
      <Accordion label="Shipping">
        <p>Details</p>
      </Accordion>
    )
    expect(queryByText('Details')).toBe(null)
  })

  it('controlled: onToggle fires and open is obeyed', () => {
    const onToggle = vi.fn()
    const { getByRole, getByText } = render(
      <Accordion label="Costs" open onToggle={onToggle}>
        <p>Line items</p>
      </Accordion>
    )
    expect(getByText('Line items')).toBeTruthy()
    fireEvent.click(getByRole('button'))
    expect(onToggle).toHaveBeenCalled()
  })

  it('trailing content forces the chevron leading so they never collide', () => {
    const { getByRole } = render(
      <Accordion label="Total" chevron="trailing" trailing={<span>$120.00</span>}>
        <p>x</p>
      </Accordion>
    )
    const trigger = getByRole('button')
    const svgs = trigger.querySelectorAll('svg')
    expect(svgs.length).toBeGreaterThan(0)
    expect(trigger.lastElementChild?.contains(svgs[0])).toBe(false)
  })

  it('disabled fades the whole row, not just the trigger text', () => {
    const { container } = render(
      <Accordion label="Shipping" disabled>
        <p>Details</p>
      </Accordion>
    )
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toMatch(/opacity-50/)
  })

  it("the header uses Body/Medium type, not Button's default Small", () => {
    const { getByRole } = render(
      <Accordion label="Shipping">
        <p>Details</p>
      </Accordion>
    )
    expect(getByRole('button').className).toMatch(/text-body/)
  })

  it('hover paints no background; only the chevron brightens to the default text colour', () => {
    const { getByRole } = render(
      <Accordion label="Shipping">
        <p>Details</p>
      </Accordion>
    )
    const trigger = getByRole('button')
    expect(trigger.className).not.toMatch(/hover:bg-/)
    expect(trigger.className).toMatch(/hover:opacity-100/)
    const chevron = trigger.querySelector('svg')
    expect(chevron?.getAttribute('class')).toMatch(/text-muted-foreground/)
    const tokens = (chevron?.getAttribute('class') ?? '').split(/\s+/)
    expect(tokens).toContain('group-enabled:group-hover:text-foreground')
  })

  // A disabled Accordion must not change on hover. The bare `group-hover:` token would brighten
  // the chevron of a disabled trigger; `group-enabled:` guards it.
  it('a disabled Accordion does not brighten its chevron on hover: the hover class is guarded by enabled', () => {
    const { getByRole } = render(
      <Accordion label="Shipping" disabled>
        <p>Details</p>
      </Accordion>
    )
    const tokens = (getByRole('button').querySelector('svg')?.getAttribute('class') ?? '').split(
      /\s+/
    )
    expect(tokens).toContain('group-enabled:group-hover:text-foreground')
    expect(tokens).not.toContain('group-hover:text-foreground')
  })

  // The trigger is a tertiary Button, which carries no border class. Neither does the Accordion
  // add one, and `disabled:opacity-100` already holds the trigger at 1 (the root fades the row),
  // so a `disabled:hover:` twin is dead code.
  it('the trigger carries no border class and no disabled:hover:opacity guard of its own', () => {
    const { getByRole } = render(
      <Accordion label="Shipping" disabled>
        <p>Details</p>
      </Accordion>
    )
    const tokens = Array.from(getByRole('button').classList)
    expect(tokens.filter((token) => /(^|:)border(-|$)/.test(token))).toEqual([])
    expect(tokens).not.toContain('border-transparent')
    expect(tokens).not.toContain('disabled:hover:opacity-100')
    expect(tokens).toContain('hover:opacity-100')
    expect(tokens).toContain('disabled:opacity-100')
  })
})
