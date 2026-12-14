import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { crumbNav } from '@/app/admin/tests/crumbs'

import { RefinerDraft, RefinerOrderScreen } from '../_components'
import {
  ADMIN,
  ORDER,
  ORG,
  REFINER,
  desktop,
  employees,
  order,
  routesFor,
  stubApi,
} from './fixtures'

// Rulings 155 and 156: assigning and reassigning is the owner's. The API
// answers 403 to an employee who names an assignee on a refiner order create
// other than themself, and to every PATCH of assigned_to_id, so the refiner
// draft sends none and the refiner header shows the assignee as text. The role
// comes from the session the shell reads it from (useGetSession).

const session: { user: { id: string; role: string } | null } = { user: null }

vi.mock('@/shared/hooks/auth/queries', () => ({
  useGetSession: () => ({
    user: session.user,
    session: null,
    error: null,
    isPending: false,
    retry: vi.fn(),
  }),
  useSignOut: () => ({ mutate: vi.fn(), isPending: false }),
}))

const push = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/admin/orders/refiners/new',
  useSearchParams: () => new URLSearchParams(),
}))

const wrap = (node: React.ReactNode) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

const refiners = [
  {
    id: REFINER,
    logo: null,
    created_at: null,
    updated_at: null,
    organization: { id: ORG, name: 'Elemetal Refining', email: null, phone: null, enabled: true },
  },
]

const pick = async (name: string, option: string) => {
  fireEvent.keyDown(await screen.findByRole('combobox', { name }), { key: 'Enter' })
  fireEvent.keyDown(await screen.findByRole('option', { name: option }), { key: 'Enter' })
}

const asEmployee = () => {
  session.user = { id: ADMIN, role: 'employee' }
}
const asOwner = () => {
  session.user = { id: ADMIN, role: 'owner' }
}

beforeEach(() => {
  desktop(true)
  push.mockReset()
})

afterEach(() => {
  vi.unstubAllGlobals()
  session.user = null
})

const drafting = () =>
  stubApi({
    'GET /suppliers/get_all': refiners,
    'GET /employees': employees,
    'POST /refining/orders': order(),
  })

const createPost = (calls: ReturnType<typeof stubApi>) =>
  calls.find((c) => c.method === 'POST' && c.url.pathname.endsWith('/refining/orders'))

describe('the refiner draft assignee', () => {
  test('an employee session draws the draft with no Assigned to select', async () => {
    asEmployee()
    drafting()
    wrap(<RefinerDraft direction="buy" />)
    expect(await screen.findByText('Draft purchase order')).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: 'Assigned to' })).toBeNull()
  })

  test('a refiner order an employee creates is posted with no assigned_to_id at all', async () => {
    asEmployee()
    const calls = drafting()
    wrap(<RefinerDraft direction="buy" />)
    expect(await screen.findByText('Draft purchase order')).toBeTruthy()
    await pick('Refiner', 'Elemetal Refining')
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(createPost(calls)).toBeTruthy())
    const body = createPost(calls)!.body as Record<string, unknown>
    expect(body.refiner_id).toBe(REFINER)
    expect(body.direction).toBe('buy')
    expect('assigned_to_id' in body).toBe(false)
  })

  test('an owner may choose who a refiner order goes to, and the choice is posted', async () => {
    asOwner()
    const calls = drafting()
    wrap(<RefinerDraft direction="buy" />)
    expect(await screen.findByText('Draft purchase order')).toBeTruthy()
    await pick('Refiner', 'Elemetal Refining')
    await pick('Assigned to', 'Dana Whitlock')
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(createPost(calls)).toBeTruthy())
    expect((createPost(calls)!.body as Record<string, unknown>).assigned_to_id).toBe(ADMIN)
  })

  test('an owner who chooses nobody still posts the assignee, as unassigned', async () => {
    asOwner()
    const calls = drafting()
    wrap(<RefinerDraft direction="buy" />)
    expect(await screen.findByText('Draft purchase order')).toBeTruthy()
    await pick('Refiner', 'Elemetal Refining')
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(createPost(calls)).toBeTruthy())
    const body = createPost(calls)!.body as Record<string, unknown>
    expect('assigned_to_id' in body).toBe(true)
    expect(body.assigned_to_id).toBeNull()
  })
})

describe('the refiner order header assignee', () => {
  test('an employee session draws the header with the assignee as text and no Assigned to select', async () => {
    asEmployee()
    stubApi(routesFor(order({ assigned_to_id: ADMIN })))
    wrap(<RefinerOrderScreen orderId={ORDER} />)
    expect(await screen.findByText('Elemetal Refining')).toBeTruthy()
    const header = within(crumbNav().parentElement as HTMLElement)
    expect(header.queryByRole('combobox', { name: 'Assigned to' })).toBeNull()
    expect((await header.findAllByText(/Dana Whitlock/)).length).toBeGreaterThan(0)
  })

  test('an owner session draws the Assigned to select, showing the assignee', async () => {
    asOwner()
    stubApi(routesFor(order({ assigned_to_id: ADMIN })))
    wrap(<RefinerOrderScreen orderId={ORDER} />)
    expect(await screen.findByText('Elemetal Refining')).toBeTruthy()
    const select = await screen.findByRole('combobox', { name: 'Assigned to' })
    await waitFor(() => expect(select.textContent).toContain('Dana Whitlock'))
  })
})
