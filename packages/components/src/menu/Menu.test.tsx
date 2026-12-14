import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as React from 'react'

import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from './Menu'
import { expectNoAxeViolations } from '../test/axe'
import { expectNoHoverLook, expectShowsNotAllowed } from '../test/disabledClasses'

function openMenu() {
  return render(
    <Menu open modal={false}>
      <MenuTrigger asChild>
        <button>Actions</button>
      </MenuTrigger>
      <MenuContent>
        <MenuLabel>Order PO-2189</MenuLabel>
        <MenuItem>
          Edit details
          <MenuShortcut>⌘E</MenuShortcut>
        </MenuItem>
        <MenuSeparator />
        <MenuItem intent="danger">Delete address</MenuItem>
      </MenuContent>
    </Menu>
  )
}

describe('Menu', () => {
  it('is a real menu of menuitems, and axe finds nothing', async () => {
    openMenu()
    const menu = document.body.querySelector('[role="menu"]') as HTMLElement
    expect(menu).toBeTruthy()
    const items = document.body.querySelectorAll('[role="menuitem"]')
    expect(items.length).toBe(2)
    await expectNoAxeViolations(document.body)
  })

  it('danger intent carries destructive on the item', () => {
    openMenu()
    const items = [...document.body.querySelectorAll('[role="menuitem"]')]
    const danger = items.find((i) => i.textContent === 'Delete address') as HTMLElement
    expect(danger.className).toContain('text-destructive')
  })

  it('open menu adds no body padding', () => {
    openMenu()
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(false)
    expect(document.body.style.paddingRight).toBe('')
  })

  it('the trigger declares the popup relationship', () => {
    const { container } = openMenu()
    const trigger = container.querySelector('button') as HTMLElement
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
  })

  it('separators are separators, not styling', () => {
    openMenu()
    expect(document.body.querySelector('[role="separator"]')).toBeTruthy()
  })

  it('rows carry the drawn 3xs gap and text-small label size', () => {
    openMenu()
    const content = document.body.querySelector('[role="menu"]') as HTMLElement
    expect(content.className).toContain('flex-col')
    expect(content.className).toContain('gap-3xs')
    const item = document.body.querySelector('[role="menuitem"]') as HTMLElement
    expect(item.className).toContain('text-small')
    expect(item.className).not.toContain('text-sm ')
  })

  it('group label is eyebrow-styled (packages/theme/typography.css .eyebrow), not raw utilities', () => {
    const { getByText } = openMenu()
    const label = getByText('Order PO-2189')
    expect(label.className).toContain('eyebrow')
    expect(label.className).toContain('text-placeholder')
    expect(label.className).not.toContain('font-mono')
    expect(label.className).not.toContain('tracking-widest')
    const shortcut = getByText('⌘E')
    expect(shortcut.className).toContain('text-micro')
    expect(shortcut.className).not.toContain('tracking-widest')
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. A disabled item is
// a Radix part marked `data-disabled` (a div, so no `disabled` attribute). It carried
// `cursor-default` and `data-[disabled]:pointer-events-none`, so a disabled item showed whatever lay
// beneath it. It takes the pointer and shows not-allowed; Radix itself refuses the select.
describe('a disabled Menu item shows the not-allowed cursor', () => {
  const onEdit = vi.fn()
  const onArchive = vi.fn()
  const openWithDisabled = () =>
    render(
      <Menu open modal={false}>
        <MenuTrigger asChild>
          <button>Actions</button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={onEdit}>Edit details</MenuItem>
          <MenuItem disabled onSelect={onArchive}>
            Archive
          </MenuItem>
        </MenuContent>
      </Menu>
    )
  const item = (name: string) =>
    [...document.body.querySelectorAll('[role="menuitem"]')].find(
      (el) => el.textContent === name
    ) as HTMLElement

  it('shows not-allowed, with pointer events switched on', () => {
    openWithDisabled()
    expect(item('Archive').hasAttribute('data-disabled')).toBe(true)
    expectShowsNotAllowed(item('Archive'), 'disabled item')
  })

  it('does not change on hover, and an enabled item keeps its default cursor', () => {
    openWithDisabled()
    expectNoHoverLook(Array.from(item('Archive').classList), 'disabled item')
    expect(Array.from(item('Edit details').classList)).toContain('cursor-default')
  })

  it('a click, a pointer press and a key press select nothing and leave the menu open', async () => {
    onEdit.mockClear()
    onArchive.mockClear()
    openWithDisabled()
    const user = userEvent.setup()
    await user.click(item('Archive'))
    await user.pointer({ keys: '[MouseLeft>]', target: item('Archive') })
    await user.pointer({ keys: '[/MouseLeft]', target: item('Archive') })
    fireEvent.keyDown(item('Archive'), { key: 'Enter' })
    fireEvent.keyDown(item('Archive'), { key: ' ' })
    expect(onArchive).not.toHaveBeenCalled()
    expect(onEdit).not.toHaveBeenCalled()
    expect(document.body.querySelector('[role="menu"]')).toBeTruthy()
  })
})
