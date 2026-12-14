import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { crumbNav, link, page, precedes, trailOf } from '@/app/admin/tests/crumbs'

import { OrdersScreen } from '../_components'
import { ID_A, ID_B, desktop, item, stubApi, type Routes } from './fixtures'

const { push, url } = vi.hoisted(() => ({ push: vi.fn(), url: { search: '' } }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/admin/orders',
  useSearchParams: () => new URLSearchParams(url.search),
}))

const REFINER = '00000000-0000-4000-8000-0000000000f1'
const ORG = '00000000-0000-4000-8000-0000000000f2'
const SITE = '00000000-0000-4000-8000-0000000000f3'

const sorts = [
  {
    id: ID_A,
    key: 'newest',
    label: 'Newest first',
    sort_field: 'created_at',
    descending: true,
    sort_order: 1,
  },
]

function routes(over: Routes = {}): Routes {
  return {
    'GET /orders/sorts': sorts,
    'GET /employees': [
      { id: ID_A, user_id: ID_A, role: 'admin', enabled: true, name: 'Ann Admin' },
    ],
    'GET /suppliers/get_all': [
      {
        id: REFINER,
        logo: null,
        organization: { id: ORG, name: 'Elemetal', email: null, phone: null, enabled: true },
      },
    ],
    'GET /locations': [{ id: SITE, organization_id: ORG, name: 'Dallas', enabled: true }],
    'GET /search': [],
    'GET /pricing/selection': {
      order_count: 2,
      lot_count: 10,
      estimated_value: 15532.7,
      fine_oz: [{ metal_id: 'Gold', oz: 6.18 }],
    },
    'GET /orders/summary': {
      orders: 66,
      unassigned_lots: 26,
      states: [
        { state: 'Awaiting Receipt', count: 12 },
        { state: 'Ready to Pay', count: 4 },
        { state: 'Completed', count: 50 },
      ],
    },
    'GET /orders': {
      counts: { orders: 2, unassigned_lots: 18 },
      items: [item(ID_A, 2481, ['assign_lots', 'cancel']), item(ID_B, 2488, ['cancel'])],
    },
    ...over,
  }
}

const choose = async (combobox: HTMLElement, option: string) => {
  fireEvent.keyDown(combobox, { key: 'Enter' })
  fireEvent.keyDown(await screen.findByRole('option', { name: option }), { key: 'Enter' })
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <OrdersScreen />
    </QueryClientProvider>
  )
}

beforeEach(() => desktop(true))

afterEach(() => {
  vi.unstubAllGlobals()
  url.search = ''
})

describe('the orders screen', () => {
  test('a click on a card body opens the order; a click on its lot row does not', async () => {
    push.mockClear()
    stubApi(routes())
    mount()
    const name = (await screen.findAllByText('Marguerite Whitfield'))[0]!
    const card = name.closest('article') as HTMLElement
    fireEvent.click(within(card).getByText('14K Gold'), { detail: 1 })
    expect(push).not.toHaveBeenCalled()
    fireEvent.click(within(card).getByText('PO-2481'), { detail: 1 })
    expect(push).toHaveBeenCalledWith(`/admin/orders/${ID_A}`)
  })

  test('a lot line shows the server fine oz and value, formatted', async () => {
    stubApi(routes())
    mount()
    await screen.findByText('PO-2481')
    expect(screen.getAllByText('2.823 toz')).toHaveLength(2)
    expect(screen.getAllByText('$11,516.57')).toHaveLength(2)
  })

  test('renders the frame and one card per order with the server estimate', async () => {
    stubApi(routes())
    mount()
    expect(await screen.findByText('PO-2481')).toBeTruthy()
    expect(screen.getByText('PO-2488')).toBeTruthy()
    expect(screen.getAllByText(/3 lots · \$18,420 est\./)).toHaveLength(2)
    expect(screen.getByRole('heading', { name: 'Orders & Lots' })).toBeTruthy()
    expect(
      await screen.findByText(
        '66 orders · 12 awaiting receipt · 4 ready to pay · 26 unassigned lots'
      )
    ).toBeTruthy()
    expect(screen.getByText('2 matching')).toBeTruthy()
    expect(screen.getAllByText(/Received Sep 2, \d{1,2}:\d{2} (AM|PM)/)).toHaveLength(2)
  })

  test('the filters become list params', async () => {
    const calls = stubApi(routes())
    mount()
    await screen.findByText('PO-2481')
    fireEvent.click(screen.getByRole('radio', { name: 'Awaiting Finalize' }))
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.url.pathname.endsWith('/orders') &&
            c.url.searchParams.get('state') === 'Awaiting Finalize'
        )
      ).toBe(true)
    )
    fireEvent.click(screen.getByRole('button', { name: 'Sales' }))
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.url.pathname.endsWith('/orders') && c.url.searchParams.get('direction') === 'sale'
        )
      ).toBe(true)
    )
    const last = calls.filter((c) => c.url.pathname.endsWith('/orders')).at(-1)!
    expect(last.url.searchParams.get('limit')).toBe('24')
    expect(last.url.searchParams.get('offset')).toBe('0')
  })

  test('Show defaults to In progress and sends every state but Completed and Cancelled', async () => {
    const calls = stubApi(routes())
    mount()
    await screen.findByText('PO-2481')
    const first = calls.find((c) => c.url.pathname.endsWith('/orders'))!
    const states = first.url.searchParams.getAll('state')
    expect(states.length).toBeGreaterThan(0)
    expect(states).not.toContain('Completed')
    expect(states).not.toContain('Cancelled')
    expect(states).toContain('Awaiting Receipt')
    await choose(screen.getByRole('combobox', { name: 'Show' }), 'All')
    await waitFor(() => {
      const last = calls.filter((c) => c.url.pathname.endsWith('/orders')).at(-1)!
      expect(last.url.searchParams.getAll('state')).toEqual([])
    })
  })

  test('pagination is always visible and drives offset from the filtered total', async () => {
    const calls = stubApi(
      routes({
        'GET /orders': {
          counts: { orders: 50, unassigned_lots: 3 },
          items: [item(ID_A, 2481, ['cancel'])],
        },
      })
    )
    mount()
    await screen.findByText('PO-2481')
    expect(screen.getByText('50 matching')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }))
    await waitFor(() => {
      const last = calls.filter((c) => c.url.pathname.endsWith('/orders')).at(-1)!
      expect(last.url.searchParams.get('offset')).toBe('24')
    })
  })

  test('shows pagination for a single page', async () => {
    stubApi(routes())
    mount()
    await screen.findByText('PO-2481')
    expect(screen.getByRole('button', { name: 'Page 1' })).toBeTruthy()
  })

  test('the mobile state-chip row scrolls without a visible scrollbar', async () => {
    desktop(false)
    stubApi(routes())
    mount()
    await screen.findByText('PO-2481')
    const row = document.querySelector('.overflow-x-auto')
    expect(row?.className).toContain('no-scrollbar')
  })

  test('the debounced search is passed to the list as q', async () => {
    const calls = stubApi(routes())
    mount()
    await screen.findByText('PO-2481')
    fireEvent.change(screen.getByRole('textbox', { name: 'Search orders' }), {
      target: { value: 'Earle' },
    })
    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.url.pathname.endsWith('/orders') && c.url.searchParams.get('q') === 'Earle'
        )
      ).toBe(true)
    )
  })

  test('Show maps to has_unassigned_lots and Assigned to to assigned_to_id', async () => {
    const calls = stubApi(routes())
    mount()
    await screen.findByText('PO-2481')
    await choose(screen.getByRole('combobox', { name: 'Show' }), 'Unassigned')
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.url.pathname.endsWith('/orders') &&
            c.url.searchParams.get('has_unassigned_lots') === 'true'
        )
      ).toBe(true)
    )
    await choose(screen.getByRole('combobox', { name: 'Assigned to' }), 'Unassigned')
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.url.pathname.endsWith('/orders') &&
            c.url.searchParams.get('assigned_to_id') === 'unassigned'
        )
      ).toBe(true)
    )
  })

  test('selection shows the server summary and totals', async () => {
    stubApi(routes())
    mount()
    await screen.findByText('PO-2481')
    const boxes = screen.getAllByRole('checkbox')
    fireEvent.click(boxes[0])
    fireEvent.click(boxes[1])
    const bar = await screen.findByRole('region', { name: 'Selection' })
    expect(await within(bar).findByText('2 orders selected · 10 lots')).toBeTruthy()
    expect(within(bar).getByText('$15,532.70 est. · 6.18 toz fine gold')).toBeTruthy()
    expect(within(bar).getByText('Batch into')).toBeTruthy()
  })

  test('the batch action is enabled only when every selected order offers it', async () => {
    stubApi(routes())
    mount()
    await screen.findByText('PO-2481')
    const boxes = screen.getAllByRole('checkbox')
    fireEvent.click(boxes[0])
    let bar = await screen.findByRole('region', { name: 'Selection' })
    expect(within(bar).getByRole('combobox').hasAttribute('disabled')).toBe(false)
    fireEvent.click(boxes[1])
    bar = await screen.findByRole('region', { name: 'Selection' })
    await waitFor(() =>
      expect(within(bar).getByRole('combobox').hasAttribute('disabled')).toBe(true)
    )
    expect(within(bar).getByText('Every selected order must offer Assign lots.')).toBeTruthy()
  })

  test('submitting posts the order ids with the refiner and location', async () => {
    const calls = stubApi(
      routes({
        'POST /refining/orders/batch': { order: {}, taken: 3, skipped: [] },
      })
    )
    mount()
    await screen.findByText('PO-2481')
    fireEvent.click(screen.getAllByRole('checkbox')[0])
    const bar = await screen.findByRole('region', { name: 'Selection' })
    await choose(within(bar).getByRole('combobox'), 'Elemetal · Dallas')
    fireEvent.click(within(bar).getByRole('button', { name: 'Batch' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true))
    const post = calls.find((c) => c.method === 'POST')!
    expect(post.body).toEqual({ refiner_id: REFINER, location_id: SITE, order_ids: [ID_A] })
  })

  test('mobile labels the same control Send to', async () => {
    desktop(false)
    stubApi(routes())
    mount()
    await screen.findByText('PO-2481')
    fireEvent.click(screen.getAllByRole('checkbox')[0])
    const bar = await screen.findByRole('region', { name: 'Selection' })
    expect(within(bar).getByText('Send to')).toBeTruthy()
  })

  test('the totals line ignores the filters; the matching count follows them', async () => {
    const calls = stubApi(
      routes({
        'GET /orders': (url: URL) =>
          url.searchParams.get('state') === 'Awaiting Finalize'
            ? { counts: { orders: 1, unassigned_lots: 0 }, items: [item(ID_A, 2481, [])] }
            : {
                counts: { orders: 2, unassigned_lots: 18 },
                items: [item(ID_A, 2481, []), item(ID_B, 2488, [])],
              },
      })
    )
    mount()
    expect(await screen.findByText('2 matching')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Awaiting Finalize' }))
    expect(await screen.findByText('1 matching')).toBeTruthy()
    expect(
      screen.getByText('66 orders · 12 awaiting receipt · 4 ready to pay · 26 unassigned lots')
    ).toBeTruthy()
    const summaries = calls.filter((c) => c.url.pathname.endsWith('/orders/summary'))
    expect(summaries.every((c) => [...c.url.searchParams.keys()].join() === 'direction')).toBe(true)
  })

  test('an empty list says so', async () => {
    stubApi(routes({ 'GET /orders': { counts: { orders: 0, unassigned_lots: 0 }, items: [] } }))
    mount()
    expect(await screen.findByText('No orders here')).toBeTruthy()
    expect(screen.getByText('Orders that match these filters show here.')).toBeTruthy()
  })

  test('a failed list shows the error with Try again', async () => {
    const { 'GET /orders': _omit, ...rest } = routes()
    stubApi(rest)
    mount()
    expect(await screen.findByText("Couldn't load orders")).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })

  test('while loading it shows the skeletons', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {}))
    )
    mount()
    expect(screen.getByRole('status', { name: 'Loading orders' })).toBeTruthy()
  })

  test('pages by 24 over counts.orders', async () => {
    const calls = stubApi(
      routes({
        'GET /orders': {
          counts: { orders: 120, unassigned_lots: 0 },
          items: [item(ID_A, 2481, [])],
        },
      })
    )
    mount()
    await screen.findByText('PO-2481')
    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }))
    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.url.pathname.endsWith('/orders') && c.url.searchParams.get('offset') === '24'
        )
      ).toBe(true)
    )
  })
})

// Ruling 176: a breadcrumb mirrors the URL path. /admin/orders is Admin > Orders;
// the Purchases and Sales chips change the query, not the path, so they add no crumb.
describe('the orders breadcrumb', () => {
  const crumbs = () => screen.getByRole('navigation', { name: 'Breadcrumb' })
  const labels = () =>
    within(crumbs())
      .getAllByRole('listitem')
      .map((li) => li.textContent?.trim())

  describe.each([
    { chip: 'Purchases', search: '', other: 'Sales' },
    { chip: 'Sales', search: '?direction=sale', other: 'Purchases' },
  ])('with the $chip chip selected', ({ chip, search, other }) => {
    const open = async () => {
      url.search = search
      stubApi(routes())
      mount()
      await screen.findByText('PO-2481')
    }

    test('it has exactly two crumbs, Admin and Orders', async () => {
      await open()
      expect(labels()).toEqual(['Admin', 'Orders'])
    })

    test('Admin is the only link, and it goes to /admin', async () => {
      await open()
      const links = within(crumbs()).getAllByRole('link')
      expect(links.map((a) => a.textContent)).toEqual(['Admin'])
      expect(links[0]!.getAttribute('href')).toBe('/admin')
    })

    test('Orders is the current page: not a link, marked aria-current', async () => {
      await open()
      const nav = within(crumbs())
      expect(nav.queryByRole('link', { name: 'Orders' })).toBeNull()
      expect(nav.getByText('Orders').getAttribute('aria-current')).toBe('page')
    })

    test('neither chip label is a crumb', async () => {
      await open()
      expect(within(crumbs()).queryByText(chip)).toBeNull()
      expect(within(crumbs()).queryByText(other)).toBeNull()
    })

    test('both chips still render, the selected one marked current', async () => {
      await open()
      expect(screen.getByRole('button', { name: chip }).getAttribute('aria-current')).toBe('page')
      expect(screen.getByRole('button', { name: other }).getAttribute('aria-current')).toBeNull()
    })
  })

  test('choosing the other chip leaves the crumbs at Admin and Orders', async () => {
    stubApi(routes())
    mount()
    await screen.findByText('PO-2481')
    fireEvent.click(screen.getByRole('button', { name: 'Sales' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sales' }).getAttribute('aria-current')).toBe(
        'page'
      )
    )
    expect(labels()).toEqual(['Admin', 'Orders'])
  })
})

// The screen reads its layout from `lg`; NewOrderButton, given no layout, reads `md`.
// This viewport sets the two apart, so the test shows which one decided: the layout
// prop the screen hands to the button (OrdersScreen, the AdminHeader action).
function viewport(on: { md: boolean; lg: boolean }) {
  window.matchMedia = ((query: string) => {
    const px = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? 0)
    return {
      matches: px >= 1024 ? on.lg : px >= 768 ? on.md : on.md || on.lg,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }
  }) as unknown as typeof window.matchMedia
}

describe('the New order button takes its layout from the screen', () => {
  test('desktop: the button carries its Plus icon, whatever its own breakpoint says', async () => {
    viewport({ md: false, lg: true })
    stubApi(routes())
    mount()
    const button = await screen.findByRole('button', { name: 'New order' })
    expect(button.querySelector('svg')).not.toBeNull()
  })

  test('mobile: the button has no icon, even on a 768 px tablet where its own breakpoint says desktop', async () => {
    viewport({ md: true, lg: false })
    stubApi(routes())
    mount()
    const button = await screen.findByRole('button', { name: 'New order' })
    expect(button.querySelector('svg')).toBeNull()
  })
})

// Ruling 176 and item 19 of docs/waves/staging-fixes-2026-12-13.md: the breadcrumb shows on
// mobile as on desktop. Figma draws it as the first child of the Head of the Mobile Admin
// Header (917:13054, Breadcrumb 917:13054;734:325), above the title.
describe('the orders breadcrumb on mobile', () => {
  const open = async () => {
    desktop(false)
    stubApi(routes())
    mount()
    await screen.findByText('PO-2481')
  }

  test('it draws the same crumbs as desktop: Admin links to /admin, Orders is the page', async () => {
    await open()
    expect(trailOf()).toEqual([link('Admin', '/admin'), page('Orders')])
  })

  test('it sits above the title, as in the Mobile Admin Header', async () => {
    await open()
    const title = screen.getByRole('heading', { name: 'Orders & Lots' })
    expect(precedes(crumbNav(), title)).toBe(true)
  })

  test('the Sales chip still adds no crumb', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Sales' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sales' }).getAttribute('aria-current')).toBe(
        'page'
      )
    )
    expect(trailOf()).toEqual([link('Admin', '/admin'), page('Orders')])
  })
})
