import { beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

import { link, page, trailOf } from '@/app/admin/tests/crumbs'

const locksCalls = vi.hoisted(() => [] as Record<string, unknown>[])
const media = vi.hoisted(() => ({ desktop: true }))

vi.mock('@dorado/components', async (original) => ({
  ...(await original<typeof import('@dorado/components')>()),
  useMediaUp: () => media.desktop,
}))
vi.mock('@dorado/client', async (original) => ({
  ...(await original<typeof import('@dorado/client')>()),
  useUserNames: () => ({ data: [] }),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/admin/pricing/spots',
  redirect: vi.fn(),
}))
vi.mock('../_api', () => {
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false })
  return {
    useLiveBoard: () => undefined,
    useBoard: () => ({
      data: { spots: [], paused: [], market_open: true, next_market_open: null },
    }),
    useAdjustments: () => ({ data: [] }),
    useSources: () => ({ data: [] }),
    useSparkline: () => [],
    useLocks: (filters: Record<string, unknown>) => {
      locksCalls.push(filters)
      return { data: { items: [], total: 0, page_size: 8 } }
    },
    useFreezeAll: mutation,
    useRefreshSpots: mutation,
    useRemoveAdjustment: mutation,
    useUnlockSpotLock: mutation,
    useUpdateSpotSource: mutation,
  }
})

const { SpotsScreen } = await import('../_components')

beforeEach(() => {
  locksCalls.length = 0
  media.desktop = true
})

describe('the spots page', () => {
  test('the Order Locks panel opens on All', () => {
    render(<SpotsScreen />)
    expect(locksCalls[0]?.status).toBe('all')
    expect(locksCalls.every((call) => call.status === 'all')).toBe(true)
    const select = screen.getByRole('combobox', { name: /Lock status/ })
    expect(select.textContent).toContain('All')
    expect(select.textContent).not.toContain('Active')
  })

  test('Reset returns the Order Locks panel to All', async () => {
    render(<SpotsScreen />)
    fireEvent.keyDown(screen.getByRole('combobox', { name: /Lock status/ }), { key: 'Enter' })
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Active' }), { key: 'Enter' })
    expect(locksCalls.at(-1)?.status, 'the status filter did not change').toBe('active')
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(locksCalls.at(-1)?.status).toBe('all')
    expect(screen.getByRole('combobox', { name: /Lock status/ }).textContent).toContain('All')
  })

  test('ruling 174: the two card rows stretch, so no grid carries items-start', () => {
    const { container } = render(<SpotsScreen />)
    const adjustments = container.querySelector('#adjustments') as HTMLElement
    expect(adjustments).toBeTruthy()
    const outer = adjustments.parentElement as HTMLElement
    const inner = outer.lastElementChild as HTMLElement
    for (const grid of [outer, inner]) {
      expect(grid.className).toContain('grid')
      expect(grid.className).not.toContain('items-start')
    }
  })
})

// Ruling 176, item 19: the breadcrumb shows on mobile as on desktop (Pricing file 303:2536).
describe('the spots breadcrumb', () => {
  test.each([
    { desktop: true, where: 'desktop' },
    { desktop: false, where: 'mobile' },
  ])('on $where it reads Admin, Pricing, Spots, with Spots as the page', ({ desktop }) => {
    media.desktop = desktop
    render(<SpotsScreen />)
    expect(trailOf()).toEqual([
      link('Admin', '/admin'),
      link('Pricing', '/admin/pricing'),
      page('Spots'),
    ])
  })
})
