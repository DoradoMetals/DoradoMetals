import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

import { NewOrderButton } from '../CreateOrderDrawer/NewOrderButton'
import { desktop } from './createOrderFixtures'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/admin/orders',
  useSearchParams: () => new URLSearchParams(),
}))

afterEach(() => vi.unstubAllGlobals())

// Every Figma instance of this button is Size=Default (Orders file, Admin Header
// action): min height control/md, padding 16, text 13/19.5. The class names are
// the ones Button.test.tsx asserts for size=default.
const classes = (button: HTMLElement) => button.className.split(' ')

function mount(layout: 'desktop' | 'mobile') {
  desktop(layout === 'desktop')
  render(<NewOrderButton layout={layout} />)
  return screen.getByRole('button', { name: 'New order' })
}

describe('the New order button', () => {
  test('desktop: it is the default Button size, not sm', () => {
    const button = mount('desktop')
    expect(classes(button)).toContain('min-h-(--control-md)')
    expect(classes(button)).toContain('text-small')
    expect(classes(button)).not.toContain('min-h-(--control-sm)')
    expect(classes(button)).not.toContain('text-micro')
  })

  test('desktop: it keeps its leading Plus icon', () => {
    const button = mount('desktop')
    const glyph = button.querySelector('svg')
    expect(glyph?.getAttribute('class')).toContain('lucide-plus')
    expect(button.firstElementChild).toBe(glyph)
  })

  test('mobile: it is the default Button size, not sm', () => {
    const button = mount('mobile')
    expect(classes(button)).toContain('min-h-(--control-md)')
    expect(classes(button)).toContain('text-small')
    expect(classes(button)).not.toContain('min-h-(--control-sm)')
    expect(classes(button)).not.toContain('text-micro')
  })

  test('mobile: it has no leading icon', () => {
    const button = mount('mobile')
    expect(button.querySelector('svg')).toBeNull()
    expect(button.textContent).toBe('New order')
  })
})
