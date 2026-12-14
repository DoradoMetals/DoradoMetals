import { describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

import { crumbNav, link, page, precedes, trailOf } from '@/app/admin/tests/crumbs'
import { protectedRoutes } from '@/shared/types/routes'

const push = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/admin/pricing/rates',
  redirect: vi.fn(),
}))

const { PricingHeader } = await import('../_components')

describe('the pricing header', () => {
  test('marks the current section and moves to the other', () => {
    render(<PricingHeader section="rates" mobile={false} description="Rates" />)
    expect(screen.getByRole('button', { name: 'Rates' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('button', { name: 'Spots' }).getAttribute('aria-current')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Spots' }))
    expect(push).toHaveBeenCalledWith('/admin/pricing/spots')
  })

  // Ruling 176, item 19. The mobile Admin Header draws the breadcrumb first in its Head, above
  // the title (Pricing file 303:2536 and 304:3446 draw it there; their text still reads the
  // placeholder Admin > Inventory > Gold and needs the Figma worker, the code reads Admin >
  // Pricing > {section}).
  describe.each([
    { section: 'spots', label: 'Spots' },
    { section: 'rates', label: 'Rates' },
  ] as const)('the $label section', ({ section, label }) => {
    test.each([
      { mobile: false, where: 'desktop' },
      { mobile: true, where: 'mobile' },
    ])(`on $where the breadcrumb is Admin, Pricing, then ${label} as the page`, ({ mobile }) => {
      render(<PricingHeader section={section} mobile={mobile} description="x" />)
      expect(trailOf()).toEqual([
        link('Admin', '/admin'),
        link('Pricing', '/admin/pricing'),
        page(label),
      ])
    })

    test('on mobile the breadcrumb sits above the title', () => {
      render(<PricingHeader section={section} mobile description="x" />)
      expect(precedes(crumbNav(), screen.getByRole('heading', { name: 'Pricing' }))).toBe(true)
    })
  })

  test('the routes are admin only', () => {
    expect(protectedRoutes.adminPricingSpots.roles).toEqual(['employee', 'owner'])
    expect(protectedRoutes.adminPricingRates.roles).toEqual(['employee', 'owner'])
  })
})
