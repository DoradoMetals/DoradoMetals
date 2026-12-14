import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { OrderHeader } from '../_components'
import { ID_A, ID_B, ID_C, desktop, stubApi } from './fixtures'

// Rulings 155 and 156: assigning and reassigning is the owner's. The API
// answers 403 to an employee's PATCH of assigned_to_id, so the header offers
// the assignee select to an owner and not to an employee. The role comes from
// the session the shell reads it from (useGetSession).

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

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/admin/orders',
  useSearchParams: () => new URLSearchParams(),
}))

const wrap = (node: React.ReactNode) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}

const view = {
  order: { direction: 'purchase', assigned_to_id: null },
  state: 'At Refiner',
  reference: 'PO-2481',
  user: { id: ID_C, name: 'Marguerite Whitfield', email: 'm@example.invalid', orders_to_date: 7 },
}
const employees = [{ id: ID_A, user_id: ID_A, role: 'owner', enabled: true, name: 'Ann Admin' }]

beforeEach(() => desktop(true))

afterEach(() => {
  vi.unstubAllGlobals()
  session.user = null
})

describe('the order header assignee select', () => {
  test('an employee session draws the header and no Assigned to select', async () => {
    session.user = { id: ID_A, role: 'employee' }
    stubApi({ [`GET /orders/${ID_B}`]: view, 'GET /employees': employees })
    wrap(<OrderHeader orderId={ID_B} />)
    expect(await screen.findByText('Marguerite Whitfield')).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: 'Assigned to' })).toBeNull()
  })

  test('an owner session draws the Assigned to select', async () => {
    session.user = { id: ID_A, role: 'owner' }
    stubApi({ [`GET /orders/${ID_B}`]: view, 'GET /employees': employees })
    wrap(<OrderHeader orderId={ID_B} />)
    expect(await screen.findByText('Marguerite Whitfield')).toBeTruthy()
    expect(await screen.findByRole('combobox', { name: 'Assigned to' })).toBeTruthy()
  })

  test('an employee session draws the assignee as text', async () => {
    session.user = { id: ID_A, role: 'employee' }
    stubApi({
      [`GET /orders/${ID_B}`]: { ...view, order: { ...view.order, assigned_to_id: ID_A } },
      'GET /employees': employees,
    })
    wrap(<OrderHeader orderId={ID_B} />)
    expect(await screen.findByText('Marguerite Whitfield')).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: 'Assigned to' })).toBeNull()
    await waitFor(() => expect(screen.queryAllByText(/Ann Admin/).length).toBeGreaterThan(0))
  })

  test('an owner session draws the Assigned to select, showing the assignee', async () => {
    session.user = { id: ID_A, role: 'owner' }
    stubApi({
      [`GET /orders/${ID_B}`]: { ...view, order: { ...view.order, assigned_to_id: ID_A } },
      'GET /employees': employees,
    })
    wrap(<OrderHeader orderId={ID_B} />)
    expect(await screen.findByText('Marguerite Whitfield')).toBeTruthy()
    const select = await screen.findByRole('combobox', { name: 'Assigned to' })
    await waitFor(() => expect(select.textContent).toContain('Ann Admin'))
  })
})
