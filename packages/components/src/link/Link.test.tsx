import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as React from 'react'

import { Link } from './Link'
import { expectNoAxeViolations } from '../test/axe'
import { expectNoHoverLook, expectNotAllowedCursor } from '../test/disabledClasses'

describe('Link', () => {
  it('is a real anchor, and axe finds nothing', async () => {
    const { getByRole, container } = render(<Link href="/rates">Live rates</Link>)
    const a = getByRole('link', { name: 'Live rates' }) as HTMLAnchorElement
    expect(a.tagName).toBe('A')
    expect(a.getAttribute('href')).toBe('/rates')
    await expectNoAxeViolations(container)
  })

  it('asChild lends the styling to a routing anchor', () => {
    const { getByRole } = render(
      <Link asChild>
        <a href="/account">Account</a>
      </Link>
    )
    expect((getByRole('link') as HTMLAnchorElement).getAttribute('href')).toBe('/account')
  })

  it("uses the theme's text-small token", () => {
    const { getByRole } = render(<Link href="/rates">Live rates</Link>)
    expect(getByRole('link').className).toContain('text-small')
  })

  it('aria-disabled dims and shows the not-allowed cursor, with pointer events left on', () => {
    const { getByRole } = render(
      <Link href="/rates" aria-disabled="true">
        Live rates
      </Link>
    )
    expect(getByRole('link').className).toContain('aria-disabled:opacity-50')
    expectNotAllowedCursor(
      Array.from(getByRole('link').classList),
      'aria-disabled:cursor-not-allowed',
      'link'
    )
  })

  it('external renders a leading 12px icon with a 4px gap (26:513, 2026-10-09)', () => {
    const { getByRole, container } = render(
      <Link href="https://example.com" external>
        Docs
      </Link>
    )
    expect(getByRole('link').className).toContain('gap-2xs')
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('size-3')
  })

  it('intent=subtle sits on text/subtle, added 2026-10-07 (26:513)', () => {
    const { getByRole } = render(
      <Link href="/orders" intent="subtle">
        View all
      </Link>
    )
    expect(getByRole('link').className).toContain('text-subtle')
  })

  it('rest has no underline; hover and keyboard focus add a 1px underline, on every variant', () => {
    const { getAllByRole } = render(
      <>
        <Link href="/rates">Inline</Link>
        <Link href="/orders" variant="nav">
          Nav
        </Link>
      </>
    )
    for (const link of getAllByRole('link')) {
      const classes = link.className.split(/\s+/)
      expect(classes).toContain('hover:underline')
      expect(classes).toContain('focus-visible:underline')
      expect(classes).toContain('underline-offset-4')
      expect(classes).toContain('decoration-1')
      expect(classes).not.toContain('underline')
    }
  })

  it('the label is Small/Semibold at rest, on hover and when disabled', () => {
    const { getAllByRole } = render(
      <>
        <Link href="/rates">Inline</Link>
        <Link href="/orders" variant="nav">
          Nav
        </Link>
        <Link href="/rates" aria-disabled="true">
          Disabled
        </Link>
      </>
    )
    for (const link of getAllByRole('link')) {
      const classes = link.className.split(/\s+/)
      expect(classes).toContain('font-semibold')
      expect(classes).not.toContain('font-medium')
      expect(classes.some((c) => c.startsWith('hover:font-'))).toBe(false)
    }
  })
})

// Jacob, 2026-12-13: "disabled button needs cursor disabled", for every control. An anchor has no
// native `disabled`. The Link carried `aria-disabled:cursor-not-allowed` beside
// `aria-disabled:pointer-events-none`, so the cursor rule could never apply, and nothing but the
// pointer-events class stopped it: a keyboard Enter on the focused link still navigated. With the
// pointer back on, the link itself stops the action: a click does not navigate and calls no
// onClick, and it leaves the tab order.
describe('a disabled Link shows the not-allowed cursor and does nothing', () => {
  const middleClick = () =>
    new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })
  const disabled = (props: Partial<React.ComponentProps<typeof Link>> = {}) =>
    render(
      <Link href="#rates" aria-disabled="true" {...props}>
        Live rates
      </Link>
    )

  it('does not change on hover, in every intent', () => {
    for (const intent of ['neutral', 'muted', 'foreground', 'subtle', 'danger'] as const) {
      const { getByRole, unmount } = disabled({ intent })
      expectNoHoverLook(Array.from(getByRole('link').classList), `intent ${intent}`)
      unmount()
    }
    const nav = disabled({ variant: 'nav' })
    expectNoHoverLook(Array.from(nav.getByRole('link').classList), 'nav')
  })

  it('a click does not navigate and calls no onClick', () => {
    const onClick = vi.fn()
    const { getByRole } = disabled({ onClick })
    const notCancelled = fireEvent.click(getByRole('link'))
    expect(notCancelled).toBe(false)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('a boolean aria-disabled stops the click as well as the string', () => {
    const onClick = vi.fn()
    const { getByRole } = render(
      <Link href="#rates" aria-disabled onClick={onClick}>
        Live rates
      </Link>
    )
    expect(fireEvent.click(getByRole('link'))).toBe(false)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('is out of the tab order, and Enter on it, focused by hand, still goes nowhere', async () => {
    const onClick = vi.fn()
    const user = userEvent.setup()
    const { getByRole } = disabled({ onClick })
    await user.tab()
    expect(document.activeElement).not.toBe(getByRole('link'))
    getByRole('link').focus()
    await user.keyboard('{Enter}')
    expect(onClick).not.toHaveBeenCalled()
  })

  it('a link that is not aria-disabled="true" navigates, calls onClick and sits in the tab order', async () => {
    const onClick = vi.fn()
    const user = userEvent.setup()
    const { getByRole } = render(
      <Link href="#rates" aria-disabled="false" onClick={onClick}>
        Live rates
      </Link>
    )
    await user.tab()
    expect(document.activeElement).toBe(getByRole('link'))
    expect(fireEvent.click(getByRole('link'))).toBe(true)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  // A middle click opens the href in a new tab: it is an `auxclick`, not a `click`, and the old
  // `pointer-events-none` stopped it too. The link stops it like the click.
  it('a middle click does not open the link, and calls no onAuxClick', () => {
    const onAuxClick = vi.fn()
    const { getByRole } = disabled({ onAuxClick })
    const notCancelled = fireEvent(getByRole('link'), middleClick())
    expect(notCancelled).toBe(false)
    expect(onAuxClick).not.toHaveBeenCalled()
  })

  it('a middle click on a disabled link does not reach a clickable parent', () => {
    const onParent = vi.fn()
    const { getByRole } = render(
      <div onAuxClick={onParent}>
        <Link href="#rates" aria-disabled="true">
          Live rates
        </Link>
      </div>
    )
    fireEvent(getByRole('link'), middleClick())
    expect(onParent).not.toHaveBeenCalled()
  })

  it('a link that is not disabled takes the middle click and calls onAuxClick', () => {
    const onAuxClick = vi.fn()
    const { getByRole } = render(
      <Link href="#rates" onAuxClick={onAuxClick}>
        Live rates
      </Link>
    )
    expect(fireEvent(getByRole('link'), middleClick())).toBe(true)
    expect(onAuxClick).toHaveBeenCalledTimes(1)
  })

  // Button's answer, kept for every disabled control: the click does not reach a clickable parent.
  it('a click on a disabled link does not reach a clickable parent', () => {
    const onParent = vi.fn()
    const { getByRole } = render(
      <div onClick={onParent}>
        <Link href="#rates" aria-disabled="true">
          Live rates
        </Link>
      </div>
    )
    fireEvent.click(getByRole('link'))
    expect(onParent).not.toHaveBeenCalled()
  })

  // An anchor with an `href` can still be dragged to the tab bar, and the old
  // `pointer-events-none` stopped that too: a disabled link is not draggable.
  it('a disabled link renders draggable="false", even when the caller asks for true', () => {
    const plain = disabled()
    expect(plain.getByRole('link').getAttribute('draggable')).toBe('false')
    plain.unmount()
    const asked = disabled({ draggable: true })
    expect(asked.getByRole('link').getAttribute('draggable')).toBe('false')
  })

  it('a link that is not disabled sets no draggable attribute unless the caller passes one', () => {
    const plain = render(<Link href="#rates">Live rates</Link>)
    expect(plain.getByRole('link').hasAttribute('draggable')).toBe(false)
    plain.unmount()
    const off = render(
      <Link href="#rates" aria-disabled="false">
        Live rates
      </Link>
    )
    expect(off.getByRole('link').hasAttribute('draggable')).toBe(false)
  })

  it("a caller's draggable on a link that is not disabled passes through", () => {
    const on = render(
      <Link href="#rates" draggable>
        Live rates
      </Link>
    )
    expect(on.getByRole('link').getAttribute('draggable')).toBe('true')
    on.unmount()
    const off = render(
      <Link href="#rates" draggable={false}>
        Live rates
      </Link>
    )
    expect(off.getByRole('link').getAttribute('draggable')).toBe('false')
  })
})
