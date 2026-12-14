import { describe, expect, it, vi } from 'vitest'
import { fireEvent } from '@testing-library/react'
import * as React from 'react'
import { Star } from '@dorado/icons'

import { Chip, type ChipProps } from './Chip'
import { Badge } from '../badge/Badge'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '../menu/Menu'
import { classList, setup } from '../test/render'
import { expectNoAxeViolations } from '../test/axe'
import {
  expectNoHoverLook,
  expectNotAllowedCursor,
  expectNotAllowedEverywhere,
} from '../test/disabledClasses'

const states: [string, Partial<ChipProps>][] = [
  ['default', {}],
  ['selected', { selected: true }],
  ['disabled', { disabled: true }],
  ['icon', { icon: <Star aria-hidden /> }],
  ['avatar', { avatar: <img alt="" src="data:," /> }],
  ['count', { count: 3 }],
  ['count zero', { count: 0 }],
  ['dismissible', { onDismiss: () => {} }],
  ['dismissible disabled', { onDismiss: () => {}, disabled: true }],
]

describe('Chip state matrix', () => {
  it.each(states)('%s renders and axe finds nothing', async (_name, props) => {
    const { container, getAllByRole } = setup(<Chip label="Gold" {...props} />)
    expect(getAllByRole('button').length).toBeGreaterThan(0)
    await expectNoAxeViolations(container)
  })

  it('the default chip keeps its class list', () => {
    const { getByRole } = setup(<Chip label="Gold" />)
    expect(classList(getByRole('button'))).toMatchInlineSnapshot(`
      [
        "bg-card",
        "border",
        "border-border",
        "cursor-pointer",
        "disabled:cursor-not-allowed",
        "disabled:opacity-50",
        "focus-ring",
        "font-medium",
        "gap-2xs",
        "hover:bg-accent",
        "hover:border-border-strong",
        "hover:text-foreground",
        "inline-flex",
        "items-center",
        "min-h-(--control-sm)",
        "px-sm",
        "rounded-full",
        "text-muted-foreground",
        "text-small",
        "transition-colors",
      ]
    `)
  })

  // The exact tokens: a guard turned inside out (`disabled:hover:bg-accent`) also ends in
  // `hover:bg-accent`. An enabled chip carries the bare hover; a disabled one carries none.
  it('the default chip still lights its border, ground and text on hover', () => {
    const { getByRole } = setup(<Chip label="Gold" />)
    for (const look of ['hover:border-border-strong', 'hover:bg-accent', 'hover:text-foreground']) {
      expect(classList(getByRole('button')), look).toContain(look)
    }
  })

  it('a selected chip still lifts its opacity on hover', () => {
    const { getByRole } = setup(<Chip label="Gold" selected />)
    expect(classList(getByRole('button'))).toContain('hover:opacity-85')
  })

  it('a count of zero still shows 0', () => {
    const { getByRole } = setup(<Chip label="Gold" count={0} />)
    expect(getByRole('button').textContent).toBe('Gold0')
  })
})

describe('Chip behaviour', () => {
  it('controlled toggle: selected wins and the click reports', async () => {
    const onClick = vi.fn()
    const { user, getByRole } = setup(<Chip label="Gold" selected={false} onClick={onClick} />)
    await user.click(getByRole('button', { name: 'Gold' }))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(getByRole('button').getAttribute('aria-pressed')).toBe('false')
  })

  it('toggles from the keyboard through state', async () => {
    function Harness() {
      const [on, setOn] = React.useState(false)
      return <Chip label="Gold" selected={on} onClick={() => setOn(!on)} />
    }
    const { user, getByRole } = setup(<Harness />)
    await user.tab()
    await user.keyboard('{Enter}')
    expect(getByRole('button').getAttribute('aria-pressed')).toBe('true')
    await user.keyboard(' ')
    expect(getByRole('button').getAttribute('aria-pressed')).toBe('false')
  })

  it('dismiss fires alone, not the chip click, by pointer and keyboard', async () => {
    const onClick = vi.fn()
    const onDismiss = vi.fn()
    const { user, getByRole } = setup(<Chip label="Gold" onClick={onClick} onDismiss={onDismiss} />)
    await user.click(getByRole('button', { name: 'Remove Gold' }))
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(onClick).not.toHaveBeenCalled()
    getByRole('button', { name: 'Gold' }).focus()
    await user.tab()
    expect(document.activeElement).toBe(getByRole('button', { name: 'Remove Gold' }))
    await user.keyboard('{Enter}')
    expect(onDismiss).toHaveBeenCalledTimes(2)
  })

  it('a rich label names the remove button generically', () => {
    const { getByRole } = setup(<Chip label={<b>Gold</b>} onDismiss={() => {}} />)
    expect(getByRole('button', { name: 'Remove chip' })).toBeTruthy()
  })

  it('as a radio it reports aria-checked, not aria-pressed', () => {
    const { getByRole } = setup(
      <div role="radiogroup" aria-label="Metal">
        <Chip role="radio" label="Gold" selected />
      </div>
    )
    const radio = getByRole('radio', { name: 'Gold' })
    expect(radio.getAttribute('aria-checked')).toBe('true')
    expect(radio.getAttribute('aria-pressed')).toBeNull()
  })

  it('disabled ignores clicks and dismissals', async () => {
    const onClick = vi.fn()
    const onDismiss = vi.fn()
    const { user, getByRole } = setup(
      <Chip label="Gold" disabled onClick={onClick} onDismiss={onDismiss} />
    )
    await user.click(getByRole('button', { name: 'Gold' }))
    await user.click(getByRole('button', { name: 'Remove Gold' }))
    expect(onClick).not.toHaveBeenCalled()
    expect(onDismiss).not.toHaveBeenCalled()
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. A plain chip is a
// native button that carried `disabled:pointer-events-none`; a dismissible chip is a span holding
// that button and a remove Button, and the span carried `pointer-events-none` itself. Hiding the
// pointer showed the cursor of whatever lay beneath. The button carries `disabled:cursor-not-allowed`
// and takes the pointer, the native `disabled` attribute stops the click, and the span, which has
// no attribute, carries `cursor-not-allowed` with the controls inside it natively disabled.
describe('a disabled Chip shows the not-allowed cursor', () => {
  it('the toggle button carries disabled:cursor-not-allowed and no own pointer-events-none', () => {
    const { getByRole } = setup(<Chip label="Gold" disabled />)
    expectNotAllowedCursor(classList(getByRole('button')), 'disabled:cursor-not-allowed', 'chip')
  })

  it('a selected toggle button carries it too', () => {
    const { getByRole } = setup(<Chip label="Gold" selected disabled />)
    expectNotAllowedCursor(classList(getByRole('button')), 'disabled:cursor-not-allowed', 'chip')
  })

  it('the dismissible chip carries cursor-not-allowed on its wrapper and no own pointer-events-none', () => {
    const { getByRole } = setup(<Chip label="Gold" onDismiss={() => {}} disabled />)
    const wrapper = getByRole('button', { name: 'Gold' }).parentElement
    expectNotAllowedCursor(classList(wrapper), 'cursor-not-allowed', 'dismissible chip')
  })

  it('a pointer over the wrapper, the toggle or the remove button of a dismissible chip shows not-allowed', () => {
    const { getByRole } = setup(
      <Chip label="Gold" count={3} icon={<Star aria-hidden />} onDismiss={() => {}} disabled />
    )
    expectNotAllowedEverywhere(getByRole('button', { name: /^Gold/ }).parentElement!, 'chip')
  })

  it('an enabled chip keeps the pointer', () => {
    const { getByRole } = setup(<Chip label="Gold" />)
    expect(classList(getByRole('button'))).toContain('cursor-pointer')
  })
})

// A disabled chip takes the pointer now, so a hover class that survives `disabled` would light it.
describe('a disabled Chip keeps its look on hover', () => {
  const look = (props: Partial<ChipProps>) => {
    const { getByRole } = setup(<Chip label="Gold" disabled {...props} />)
    return classList(getByRole('button', { name: 'Gold' }))
  }

  it('an unselected toggle button guards its border, ground and text hover', () => {
    expectNoHoverLook(look({}), 'unselected chip')
  })

  it('a selected toggle button guards its opacity hover', () => {
    expectNoHoverLook(look({ selected: true }), 'selected chip')
  })

  it('the dismissible wrapper guards its hover, unselected and selected', () => {
    for (const selected of [false, true]) {
      const { getByRole, unmount } = setup(
        <Chip label="Gold" selected={selected} onDismiss={() => {}} disabled />
      )
      expectNoHoverLook(
        classList(getByRole('button', { name: 'Gold' }).parentElement),
        `dismissible chip, selected ${selected}`
      )
      unmount()
    }
  })

  it('an enabled dismissible chip still lights on hover', () => {
    const { getByRole } = setup(<Chip label="Gold" onDismiss={() => {}} />)
    const wrapper = classList(getByRole('button', { name: 'Gold' }).parentElement)
    for (const look of ['hover:border-border-strong', 'hover:bg-accent', 'hover:text-foreground']) {
      expect(wrapper, look).toContain(look)
    }
  })
})

// The native `disabled` attribute stops a click and a key press and React drops the click handler.
// It does not stop a pointer-down: with pointer events back on, a disabled chip as `MenuTrigger
// asChild` would hand Radix a pointer-down and the menu would open. A disabled chip passes none on,
// as the Button does.
describe('a disabled Chip does nothing', () => {
  it('passes no pointer-down to a wrapper, and an enabled one does', () => {
    const onPointerDown = vi.fn()
    const { getByRole, rerender } = setup(
      <Chip label="Gold" disabled onPointerDown={onPointerDown} />
    )
    fireEvent.pointerDown(getByRole('button'), { button: 0 })
    expect(onPointerDown).not.toHaveBeenCalled()
    rerender(<Chip label="Gold" onPointerDown={onPointerDown} />)
    fireEvent.pointerDown(getByRole('button'), { button: 0 })
    expect(onPointerDown).toHaveBeenCalledTimes(1)
  })

  it('as a MenuTrigger (asChild) it stays closed after a pointer-down; enabled it opens', () => {
    const menu = (disabled: boolean) => (
      <Menu>
        <MenuTrigger asChild>
          <Chip label="Gold" disabled={disabled} />
        </MenuTrigger>
        <MenuContent>
          <MenuItem>Edit</MenuItem>
        </MenuContent>
      </Menu>
    )
    const off = setup(menu(true))
    fireEvent.pointerDown(off.getByRole('button', { name: 'Gold' }), { button: 0, ctrlKey: false })
    expect(off.queryByRole('menu')).toBeNull()
    off.unmount()
    const on = setup(menu(false))
    fireEvent.pointerDown(on.getByRole('button', { name: 'Gold' }), { button: 0, ctrlKey: false })
    expect(on.getByRole('menu')).toBeTruthy()
  })

  it('a click and a key press reach no handler, on the chip or on its remove button', async () => {
    const handlers = { onClick: vi.fn(), onKeyDown: vi.fn(), onFocus: vi.fn(), onDismiss: vi.fn() }
    const { user, getByRole } = setup(<Chip label="Gold" disabled {...handlers} />)
    await user.click(getByRole('button', { name: 'Gold' }))
    await user.click(getByRole('button', { name: 'Remove Gold' }))
    await user.tab()
    await user.keyboard('{Enter}{ }')
    expect(document.activeElement).toBe(document.body)
    expect(handlers.onClick).not.toHaveBeenCalled()
    expect(handlers.onKeyDown).not.toHaveBeenCalled()
    expect(handlers.onFocus).not.toHaveBeenCalled()
    expect(handlers.onDismiss).not.toHaveBeenCalled()
  })

  // Button's answer, kept for every disabled control: the click does not reach a clickable parent.
  it('a click on a disabled chip does not reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, getByRole } = setup(
      <div onClick={onParent}>
        <Chip label="Gold" disabled />
      </div>
    )
    await user.click(getByRole('button', { name: 'Gold' }))
    expect(onParent).not.toHaveBeenCalled()
  })

  // The dismissible wrapper is a span disabled by class only: its own padding takes the pointer,
  // and nothing native stops the click there.
  it('a click on the disabled dismissible wrapper itself does not reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, getByRole } = setup(
      <div onClick={onParent}>
        <Chip label="Gold" onDismiss={() => {}} disabled />
      </div>
    )
    await user.click(getByRole('button', { name: 'Gold' }).parentElement!)
    expect(onParent).not.toHaveBeenCalled()
  })

  it('an enabled dismissible chip still lets a click on its wrapper reach a clickable parent', async () => {
    const onParent = vi.fn()
    const { user, getByRole } = setup(
      <div onClick={onParent}>
        <Chip label="Gold" onDismiss={() => {}} />
      </div>
    )
    await user.click(getByRole('button', { name: 'Gold' }).parentElement!)
    expect(onParent).toHaveBeenCalledTimes(1)
  })
})

describe('Badge state matrix', () => {
  const variants = ['solid', 'soft', 'outline'] as const
  const intents = ['neutral', 'success', 'danger', 'warning', 'info'] as const
  const sizes = ['sm', 'default', 'lg'] as const

  it('every variant, intent and size renders its text and axe finds nothing', async () => {
    const { container, getAllByText } = setup(
      <div>
        {variants.flatMap((variant) =>
          intents.flatMap((intent) =>
            sizes.map((size) => (
              <Badge
                key={`${variant}-${intent}-${size}`}
                variant={variant}
                intent={intent}
                size={size}
                icon={<Star aria-hidden />}
              >
                Paid
              </Badge>
            ))
          )
        )}
      </div>
    )
    expect(getAllByText('Paid')).toHaveLength(variants.length * intents.length * sizes.length)
    await expectNoAxeViolations(container)
  })

  it('the default badge keeps its class list', () => {
    const { getByText } = setup(<Badge>Paid</Badge>)
    expect(classList(getByText('Paid'))).toMatchInlineSnapshot(`
      [
        "[&_svg]:shrink-0",
        "[&_svg]:size-3",
        "bg-surface-soft",
        "font-medium",
        "gap-2xs",
        "inline-flex",
        "items-center",
        "px-xs",
        "py-3xs",
        "rounded-md",
        "text-foreground",
        "text-micro",
        "whitespace-nowrap",
      ]
    `)
  })

  it('renders zero, negative numbers and empty children', () => {
    const { container } = setup(
      <div>
        <Badge>{0}</Badge>
        <Badge>{-4}</Badge>
        <Badge />
      </div>
    )
    expect(Array.from(container.querySelectorAll('span')).map((el) => el.textContent)).toEqual([
      '0',
      '-4',
      '',
    ])
  })
})
