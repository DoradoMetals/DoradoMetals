import { afterEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { crumbNav, link, page, precedes, trailOf } from '@/app/admin/tests/crumbs'

import { RatesScreen } from '../_components'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/admin/pricing/rates',
  useSearchParams: () => new URLSearchParams(),
}))

const rate = {
  id: '00000000-0000-4000-8000-000000000001',
  metal_id: 'Gold',
  unit: 'troy_oz',
  min_qty: 0,
  max_qty: null,
  scrap_pct: 0.7,
  bullion_pct: 0.9,
  created_at: '2026-10-14T12:00:00Z',
  updated_at: '2026-10-14T12:00:00Z',
  created_by_id: null,
  updated_by_id: null,
}

const pay = {
  metal_id: 'Gold',
  unit: 'troy_oz',
  min_qty: 0,
  max_qty: null,
  scrap_pct: 0.7,
  bullion_pct: 0.9,
}

const lg = (on: boolean) => {
  window.matchMedia = ((query: string) => ({
    matches: on,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

function mount() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL | Request) => {
      const path = String(url)
      const body = path.includes('/users')
        ? []
        : path.includes('/admin')
          ? [rate]
          : path.includes('/changes')
            ? { rows: [], total: 0, page: 1, page_size: 10 }
            : [pay]
      return new Response(JSON.stringify(body), { status: 200 })
    })
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <RatesScreen />
    </QueryClientProvider>
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

// Ruling 176, item 19: the breadcrumb shows on mobile as on desktop. Pricing file 304:3446
// (Rates, mobile) draws it first in the Head of the Mobile Admin Header, above the title.
describe('the rates breadcrumb', () => {
  test.each([
    { on: true, where: 'desktop' },
    { on: false, where: 'mobile' },
  ])('on $where it reads Admin, Pricing, Rates, with Rates as the page', async ({ on }) => {
    lg(on)
    mount()
    await screen.findByRole('heading', { name: 'Gold' })
    expect(trailOf()).toEqual([
      link('Admin', '/admin'),
      link('Pricing', '/admin/pricing'),
      page('Rates'),
    ])
  })

  test('on mobile it sits above the title', async () => {
    lg(false)
    mount()
    await screen.findByRole('heading', { name: 'Gold' })
    expect(precedes(crumbNav(), screen.getByRole('heading', { name: 'Pricing', level: 1 }))).toBe(
      true
    )
  })
})
