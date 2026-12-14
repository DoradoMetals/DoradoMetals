import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import * as React from 'react'

import { EntityHeader } from './EntityHeader'
import { Badge } from '../badge/Badge'
import { Breadcrumb } from '../breadcrumb/Breadcrumb'
import { Button } from '../button/Button'
import { Select } from '../select/Select'
import { expectNoAxeViolations } from '../test/axe'

function full(layout: 'desktop' | 'mobile') {
  return render(
    <EntityHeader
      layout={layout}
      eyebrow="Purchase order"
      badge={<Badge>Open</Badge>}
      title="PO-2189"
      reference="Placed Oct 12"
      meta="Jane Doe · 3 items"
      assignedTo={<Select label="Assigned to" items={[{ value: 'a', label: 'Ana' }]} />}
      buttons={
        <>
          <Button variant="secondary">Cancel</Button>
          <Button>Approve</Button>
        </>
      }
    />
  )
}

describe('EntityHeader', () => {
  it('desktop (849:41) renders the anatomy on a card, and axe finds nothing', async () => {
    const { container, getByRole, getByText } = full('desktop')
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('bg-card')
    expect(root.className).toContain('p-md')
    expect(root.className).toContain('gap-sm')
    expect(getByRole('heading', { name: 'PO-2189' }).className).toContain('text-h2')
    const eyebrow = getByText('Purchase order')
    expect(eyebrow.className).toContain('eyebrow')
    expect(eyebrow.parentElement?.textContent).toContain('Open')
    expect(getByText('Placed Oct 12').className).toContain('text-small')
    expect(getByText('Jane Doe · 3 items').getAttribute('data-emphasis')).toBe('subtle')
    await expectNoAxeViolations(container)
  })

  it('desktop puts actions beside the identity with no hairline; buttons hug their content', () => {
    const { container, getByRole } = full('desktop')
    expect(container.querySelector('[role="none"]')).toBeNull()
    const row = getByRole('button', { name: 'Approve' }).parentElement as HTMLElement
    expect(row.className).toContain('gap-sm')
    const split = container.querySelector('.justify-between') as HTMLElement
    expect(split.className).toContain('gap-lg')
  })

  it('mobile stacks identity, hairline, actions and pads lg by md', async () => {
    const { container } = full('mobile')
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('py-lg')
    expect(root.className).toContain('px-md')
    expect(root.querySelector(':scope > [role="none"]')).toBeTruthy()
    expect(root.querySelector(':scope > .justify-between')).toBeNull()
    await expectNoAxeViolations(container)
  })

  it('every part is optional; slots render in place of their text lines', () => {
    const { queryByRole, getByText, container } = render(
      <EntityHeader
        identity={<div>Identity slot</div>}
        referenceSlot={<div>Ref slot</div>}
        actions={<div>Actions slot</div>}
      />
    )
    expect(queryByRole('heading')).toBeNull()
    expect(getByText('Identity slot')).toBeTruthy()
    expect(getByText('Ref slot')).toBeTruthy()
    expect(getByText('Actions slot')).toBeTruthy()
    expect(container.querySelector('.eyebrow')).toBeNull()
  })

  // Spot header review, difference 2 (docs/waves/staging-fixes-2026-12-13.md item 25). Library
  // Entity Header 849:41, Layout=Desktop (848:3): the Row (848:44) is HORIZONTAL, SPACE_BETWEEN, gap 24,
  // counter-axis MIN, and its Actions frame (848:19) is sizingV=FILL, VERTICAL, gap 8, SPACE_BETWEEN,
  // counter-axis MAX. So the right half is as tall as the row: the breadcrumb sits on the top edge,
  // everything after it (assign, buttons, the actions slot) on the bottom edge. Code had `items-start`
  // on the row, so the column hugged its content and the actions rode up under the breadcrumb.
  describe('desktop right half (Library 848:3)', () => {
    const crumb = <Breadcrumb items={[{ label: 'Admin', href: '/admin' }, { label: 'PO-2189' }]} />
    const tokens = (el: HTMLElement) => el.className.split(' ')

    function drawn() {
      const view = render(
        <EntityHeader
          eyebrow="Purchase order"
          title="PO-2189"
          reference="Placed Oct 12"
          meta="Jane Doe"
          breadcrumb={crumb}
          buttons={<Button>Approve</Button>}
        />
      )
      const column = view.getByRole('navigation', { name: 'Breadcrumb' })
        .parentElement as HTMLElement
      return { column, row: column.parentElement as HTMLElement }
    }

    it('the row stretches its halves: no items-* other than stretch, still space-between at gap-lg', () => {
      const { row } = drawn()
      expect(row.className).not.toMatch(/\bitems-(start|center|end|baseline)\b/)
      expect(tokens(row)).toContain('justify-between')
      expect(tokens(row)).toContain('gap-lg')
    })

    it('the actions column spreads top to bottom: space-between, right aligned, gap-xs, not shrunk to its content', () => {
      const { column } = drawn()
      expect(tokens(column)).toEqual(
        expect.arrayContaining([
          'flex',
          'flex-col',
          'justify-between',
          'items-end',
          'gap-xs',
          'shrink-0',
        ])
      )
      expect(column.className).not.toMatch(/\bself-/)
    })

    it('the breadcrumb stays first (top) and the buttons last (bottom) in that column', () => {
      const { column } = drawn()
      expect(column.firstElementChild?.getAttribute('aria-label')).toBe('Breadcrumb')
      expect(column.lastElementChild?.textContent).toBe('Approve')
    })

    it('mobile is untouched: its actions block is a plain gap-sm stack, not spread', () => {
      const { container } = render(
        <EntityHeader layout="mobile" title="x" assignedTo={<div>Assignee</div>} />
      )
      const stack = container.firstElementChild?.lastElementChild as HTMLElement
      expect(stack.textContent).toBe('Assignee')
      expect(tokens(stack)).toContain('gap-sm')
      expect(stack.className).not.toContain('justify-between')
    })
  })

  describe('breadcrumb', () => {
    const crumbs = <Breadcrumb items={[{ label: 'Admin', href: '/admin' }, { label: 'PO-2189' }]} />

    it('desktop renders it first in the actions column', () => {
      const { getByRole } = render(
        <EntityHeader title="x" breadcrumb={crumbs} assignedTo={<div>Assignee</div>} />
      )
      const column = getByRole('navigation', { name: 'Breadcrumb' }).parentElement as HTMLElement
      expect(column.firstElementChild?.getAttribute('aria-label')).toBe('Breadcrumb')
      expect(column.className).toContain('shrink-0')
    })

    it('desktop puts the select and buttons in one bottom-aligned row after the breadcrumb', () => {
      const { getByRole } = render(
        <EntityHeader
          title="x"
          breadcrumb={crumbs}
          assignedTo={<Select label="Assigned to" items={[{ value: 'a', label: 'Ana' }]} />}
          buttons={<Button>Approve</Button>}
        />
      )
      const column = getByRole('navigation', { name: 'Breadcrumb' }).parentElement as HTMLElement
      const row = column.children[1] as HTMLElement
      expect(row.className).toContain('items-end')
      expect(row.className).toContain('gap-sm')
      expect(row.contains(getByRole('combobox', { name: 'Assigned to' }))).toBe(true)
      expect(row.contains(getByRole('button', { name: 'Approve' }))).toBe(true)
      expect(row.firstElementChild?.className).toContain('w-70')
      expect((column.parentElement?.parentElement as HTMLElement).className).toContain('min-h-')
    })

    it('mobile renders it first, full width, above the identity', () => {
      const { container } = render(
        <EntityHeader layout="mobile" title="x" breadcrumb={crumbs} assignedTo={<div>A</div>} />
      )
      const root = container.firstElementChild as HTMLElement
      expect(root.firstElementChild?.getAttribute('aria-label')).toBe('Breadcrumb')
    })

    // Ruling 176, item 19. Library Entity Header 849:41, Layout=Mobile (848:45): the Breadcrumb
    // (1128:4196) is the first child of the card, above the Identity block, then the Hairline,
    // then the Actions. The mobile card has no right-hand column to put it in.
    const before = (first: Node, second: Node) =>
      (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

    it('mobile draws the breadcrumb it is given, ahead of eyebrow, title, hairline and actions', () => {
      const { container, getByRole, getByText } = render(
        <EntityHeader
          layout="mobile"
          eyebrow="Purchase order"
          badge={<Badge>Open</Badge>}
          title="PO-2189"
          breadcrumb={crumbs}
          assignedTo={<div>Assignee</div>}
          buttons={<Button>Approve</Button>}
        />
      )
      const nav = getByRole('navigation', { name: 'Breadcrumb' })
      expect(container.firstElementChild?.firstElementChild).toBe(nav)
      expect(before(nav, getByText('Purchase order'))).toBe(true)
      expect(before(nav, getByRole('heading', { name: 'PO-2189' }))).toBe(true)
      expect(before(nav, container.querySelector('[role="none"]') as Node)).toBe(true)
      expect(before(nav, getByText('Assignee'))).toBe(true)
      expect(before(nav, getByRole('button', { name: 'Approve' }))).toBe(true)
    })

    it('mobile draws it even when the card has no actions to put under a hairline', () => {
      const { container, getByRole } = render(
        <EntityHeader layout="mobile" title="PO-2189" breadcrumb={crumbs} />
      )
      const nav = getByRole('navigation', { name: 'Breadcrumb' })
      expect(container.firstElementChild?.firstElementChild).toBe(nav)
      expect(before(nav, getByRole('heading', { name: 'PO-2189' }))).toBe(true)
    })

    it('mobile and desktop draw the same crumbs', () => {
      const mobile = render(<EntityHeader layout="mobile" title="x" breadcrumb={crumbs} />)
      const mobileCrumbs = mobile.getByRole('navigation', { name: 'Breadcrumb' }).textContent
      mobile.unmount()
      const desktop = render(<EntityHeader layout="desktop" title="x" breadcrumb={crumbs} />)
      expect(desktop.getByRole('navigation', { name: 'Breadcrumb' }).textContent).toBe(mobileCrumbs)
      expect(mobileCrumbs).toContain('PO-2189')
    })

    it('mobile hides it when showBreadcrumb is false', () => {
      const { queryByRole } = render(
        <EntityHeader layout="mobile" title="x" breadcrumb={crumbs} showBreadcrumb={false} />
      )
      expect(queryByRole('navigation')).toBeNull()
    })

    it('is hidden when showBreadcrumb is false', () => {
      const { queryByRole } = render(
        <EntityHeader title="x" breadcrumb={crumbs} showBreadcrumb={false} />
      )
      expect(queryByRole('navigation')).toBeNull()
    })

    it('renders nothing extra when no breadcrumb is given', () => {
      const { queryByRole, container } = render(<EntityHeader title="x" />)
      expect(queryByRole('navigation')).toBeNull()
      expect(container.querySelectorAll('.shrink-0').length).toBe(0)
    })
  })
})
