import * as React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, within } from '@testing-library/react'

import { expectNoAxeViolations } from '@/shared/tests/axe'

import { OrderCard, type OrderCardLot } from '../OrderCard'

const lots: OrderCardLot[] = [
  { id: '1', name: '14K Gold', reference: '2481-A', fineOz: '3.527 toz', value: '$14,394.34' },
  { id: '2', name: '18K Gold', reference: '2481-B', fineOz: '2.520 toz', value: '$10,282.12' },
  {
    id: '3',
    name: 'Sterling',
    reference: '2481-C',
    fineOz: '9.249 toz',
    value: '$484.65',
    position: 'on RS-2488',
  },
]

function card(extra: Partial<React.ComponentProps<typeof OrderCard>> = {}) {
  return render(
    <OrderCard
      reference="PO-2481"
      customer="Marguerite Whitfield"
      state="Awaiting Finalize"
      lots={lots}
      moreCount={3}
      summary="5 lots · $18,420 est."
      date="Received Sep 2"
      {...extra}
    />
  )
}

describe('OrderCard', () => {
  it('purchase card (671:28446) renders customer, reference, state badge, lots, more, footer', async () => {
    const { container, getByText } = card({ onSelectedChange: () => {} })
    expect(getByText('PO-2481')).toBeTruthy()
    expect(getByText('Marguerite Whitfield')).toBeTruthy()
    expect(getByText('Awaiting Finalize').className).toContain('text-warning')
    expect(getByText('14K Gold')).toBeTruthy()
    expect(getByText('3.527 toz')).toBeTruthy()
    expect(getByText('$10,282.12')).toBeTruthy()
    expect(getByText('+3 more')).toBeTruthy()
    expect(getByText('5 lots · $18,420 est.')).toBeTruthy()
    expect(getByText('Received Sep 2')).toBeTruthy()
    expect(container.querySelector('article')?.className).toContain('border-border')
  })

  it('the customer name is the headline and the order number the muted line under it', () => {
    const { getByText } = card()
    const name = getByText('Marguerite Whitfield')
    const number = getByText('PO-2481')
    expect(name.className).toContain('font-medium')
    expect(name.className).toContain('text-foreground')
    expect(number.className).toContain('text-muted-foreground')
    expect(name.compareDocumentPosition(number) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('a lot line keeps its label on the first line and the id, fine oz and value on a row between', () => {
    const { container } = card()
    const line = container.querySelector('li') as HTMLElement
    const row = line.querySelector('[data-part="lot-figures"]') as HTMLElement
    expect(row.className).toContain('justify-between')
    expect(Array.from(row.children).map((cell) => cell.textContent)).toEqual([
      '2481-A',
      '3.527 toz',
      '$14,394.34',
    ])
    expect(within(line).getByText('14K Gold').closest('[data-part="lot-figures"]')).toBeNull()
  })

  it('a lot with no value shows a muted dash in the value cell', () => {
    const { container } = card({
      lots: [{ id: '9', name: 'Rhodium bar', reference: '2481-A', fineOz: '1.000 toz' }],
    })
    const cells = container.querySelector('[data-part="lot-figures"]')!.children
    expect(cells[2]!.textContent).toBe('—')
    expect(cells[2]!.className).toContain('text-muted-foreground')
  })

  it('a lot on another order is dimmed and shows its position beside its label', () => {
    const { getByText, container } = card()
    expect(getByText('on RS-2488')).toBeTruthy()
    const placed = container.querySelector('[data-placed]') as HTMLElement
    expect(placed.className).toContain('opacity-60')
    expect(within(placed).getByText('$484.65')).toBeTruthy()
    expect(container.querySelectorAll('li')).toHaveLength(3)
  })

  it('selected (671:28470) takes the emphasis primary border and checks the box', () => {
    const { container, getByRole } = card({ selected: true, onSelectedChange: () => {} })
    expect(container.querySelector('article')?.className).toContain('border-primary')
    expect(getByRole('checkbox').getAttribute('aria-checked')).toBe('true')
  })

  it('the checkbox reports the next value', () => {
    const onSelectedChange = vi.fn()
    const { getByRole } = card({ onSelectedChange })
    fireEvent.click(getByRole('checkbox'))
    expect(onSelectedChange).toHaveBeenCalledWith(true)
  })

  it('no checkbox without a handler, no more row without a count', () => {
    const { queryByRole, queryByText } = card({ moreCount: 0 })
    expect(queryByRole('checkbox')).toBeNull()
    expect(queryByText(/more/)).toBeNull()
  })

  it('sale card (671:28494) reads Placed and Awaiting Payment', () => {
    const { getByText } = card({
      reference: 'SO-1112',
      state: 'Awaiting Payment',
      date: 'Placed Sep 2',
    })
    expect(getByText('Placed Sep 2')).toBeTruthy()
    expect(getByText('Awaiting Payment').className).toContain('text-warning')
  })

  it('mobile (671:28731) left-aligns the more row at tile height', () => {
    const { getByText, container } = card({ layout: 'mobile' })
    expect(container.querySelector('article')?.getAttribute('data-layout')).toBe('mobile')
    expect(getByText('+3 more').className).toContain('h-9')
  })

  it('the customer name links to the order when href is given, and a context menu handler passes through', () => {
    const onContextMenu = vi.fn()
    const { getByRole, container } = card({ href: '/admin/orders/1', onContextMenu })
    expect(getByRole('link', { name: 'Marguerite Whitfield' }).getAttribute('href')).toBe(
      '/admin/orders/1'
    )
    fireEvent.contextMenu(container.querySelector('article') as HTMLElement)
    expect(onContextMenu).toHaveBeenCalled()
  })
})

describe('OrderCard height (Figma 673:20388, 332x372)', () => {
  it('desktop holds the design min height and reserves the 28px more row', () => {
    const { container } = card({ moreCount: 0 })
    expect(container.querySelector('article')?.className).toContain('min-h-[372px]')
    expect(container.querySelector('[data-part="more"]')?.className).toContain('h-7')
  })

  it('mobile has no min height and no empty more row', () => {
    const { container } = card({ layout: 'mobile', moreCount: 0 })
    expect(container.querySelector('article')?.className).not.toContain('min-h-[372px]')
    expect(container.querySelector('[data-part="more"]')).toBeNull()
  })
})

describe('OrderCard whole-card selection', () => {
  it('with nothing selected a click on the card does not toggle (the link opens the order)', () => {
    const onToggle = vi.fn()
    const { container } = card({
      href: '/o/1',
      selectable: true,
      onToggle,
      onSelectedChange: () => {},
    })
    fireEvent.click(container.querySelector('article') as HTMLElement, { detail: 1 })
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('once a card is selected, a click anywhere toggles and does not follow the link', () => {
    const onToggle = vi.fn()
    const { container, getByText } = card({
      href: '/o/1',
      selectable: true,
      selectionActive: true,
      onToggle,
      onSelectedChange: () => {},
    })
    const notPrevented = fireEvent.click(getByText('14K Gold'), { detail: 1 })
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(notPrevented).toBe(false)
    fireEvent.click(container.querySelector('a') as HTMLElement, { detail: 0 })
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('on mobile a long press starts the selection', () => {
    vi.useFakeTimers()
    const onToggle = vi.fn()
    const { container } = card({
      layout: 'mobile',
      selectable: true,
      onToggle,
      onSelectedChange: () => {},
    })
    const article = container.querySelector('article') as HTMLElement
    fireEvent.pointerDown(article, { pointerType: 'touch' })
    vi.advanceTimersByTime(600)
    expect(onToggle).toHaveBeenCalledTimes(1)
    fireEvent.pointerUp(article)
    vi.useRealTimers()
  })
})

describe('OrderCard as a link to the order', () => {
  const linked = (extra: Partial<React.ComponentProps<typeof OrderCard>> = {}) => {
    const onOpen = vi.fn()
    const onSelectedChange = vi.fn()
    const view = card({
      href: '/admin/orders/1',
      onOpen,
      onSelectedChange,
      selectable: true,
      onToggle: () => {},
      ...extra,
    })
    return { ...view, onOpen, onSelectedChange }
  }

  it('a click on the card body opens the order', () => {
    const { getByText, onOpen } = linked()
    fireEvent.click(getByText('Awaiting Finalize'), { detail: 1 })
    fireEvent.click(getByText('Received Sep 2'), { detail: 1 })
    expect(onOpen).toHaveBeenCalledTimes(2)
  })

  it('a click on a lot row or the more line does not open the order', () => {
    const { getByText, onOpen } = linked()
    fireEvent.click(getByText('14K Gold'), { detail: 1 })
    fireEvent.click(getByText('$484.65'), { detail: 1 })
    fireEvent.click(getByText('+3 more'), { detail: 1 })
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('a click on the checkbox selects and does not open the order', () => {
    const { getByRole, onOpen, onSelectedChange } = linked()
    fireEvent.click(getByRole('checkbox'), { detail: 1 })
    expect(onSelectedChange).toHaveBeenCalledWith(true)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('the card is focusable and Enter opens it', () => {
    const { container, onOpen } = linked()
    const article = container.querySelector('article') as HTMLElement
    expect(article.tabIndex).toBe(0)
    article.focus()
    expect(document.activeElement).toBe(article)
    fireEvent.keyDown(article, { key: 'Enter' })
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('Enter on the checkbox does not open the order', () => {
    const { getByRole, onOpen } = linked()
    fireEvent.keyDown(getByRole('checkbox'), { key: 'Enter' })
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('once a selection is active a body click toggles instead of opening', () => {
    const onToggle = vi.fn()
    const { getByText, onOpen } = linked({ selectionActive: true, onToggle })
    fireEvent.click(getByText('Received Sep 2'), { detail: 1 })
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('takes the Card State=Hover surface (1412:4702) and a pointer cursor', () => {
    const { container } = linked()
    const article = container.querySelector('article') as HTMLElement
    expect(article.className).toContain('cursor-pointer')
    expect(article.className).toContain('hover:bg-highest')
  })

  it('has no axe violations', async () => {
    const { container } = linked()
    await expectNoAxeViolations(container)
  })
})
