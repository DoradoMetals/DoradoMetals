import { beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

import { RefinerLots, type RefinerLotsProps } from '../RefinerLots'
import { desktop, lot } from '../../tests/fixtures'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/admin/orders/refiners/x',
  useSearchParams: () => new URLSearchParams(),
}))

beforeEach(() => desktop(true))

// The screen never prints the stored unit value 't oz'. The post-melt cell reads
// toz, as text and as the suffix of the field. The cell hands back the number
// only, so the unit it sends is not the unit it shows.
const troy = lot(1, { lotOver: { unit: 't oz' } })

function show(extra: Partial<RefinerLotsProps> = {}) {
  const handlers = {
    onAction: vi.fn(),
    onPatch: vi.fn(),
    onRemove: vi.fn(),
    onAdd: vi.fn(),
  }
  render(
    <RefinerLots
      direction="sell"
      lots={[troy]}
      prices={[]}
      editable={false}
      {...handlers}
      {...extra}
    />
  )
  return handlers
}

describe('RefinerLots, a lot in troy ounces', () => {
  test('a read-only post-melt cell reads toz, never t oz', () => {
    show()
    const cell = screen.getByText(/^139\.22\b/)
    expect(cell.textContent).toBe('139.22 toz')
    expect(screen.queryByText(/\bt oz\b/)).toBeNull()
  })

  test('an editable post-melt field ends in toz, never t oz', () => {
    show({ editable: true })
    expect(screen.getByLabelText('Post melt, 14K Gold')).toBeTruthy()
    expect(screen.getAllByText(/^(?:toz|t oz)$/).map((el) => el.textContent)).toEqual(['toz'])
    expect(screen.queryByText(/\bt oz\b/)).toBeNull()
  })

  test('an edit hands back the number and no unit', () => {
    const { onPatch } = show({ editable: true })
    const field = screen.getByLabelText('Post melt, 14K Gold')
    fireEvent.change(field, { target: { value: '140' } })
    fireEvent.blur(field)
    expect(onPatch).toHaveBeenCalledWith(troy, { post_melt: 140 })
  })
})
