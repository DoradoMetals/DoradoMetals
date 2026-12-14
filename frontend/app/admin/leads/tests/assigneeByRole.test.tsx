import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { LeadsScreen } from '../_components'
import {
  LEAD_A,
  NOW,
  USER_RENEE,
  activity,
  callsTo,
  desktop,
  employees,
  lead,
  leads,
  pageOf,
  sources,
  stubApi,
  summary,
  totals,
  type Routes,
} from './fixtures'

// Rulings 155 and 156: assigning and reassigning is the owner's. The API
// refuses an employee's bulk assign, the assignee list and an assigned_to_id
// on a lead create, so the screen offers none of them to an employee. The
// role comes from the session the shell reads it from (useGetSession).
// AssignLeadsDrawer takes no session; the screen decides whether it opens.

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
  usePathname: () => '/admin/leads',
  useSearchParams: () => new URLSearchParams(),
}))

const routes = (over: Routes = {}): Routes => ({
  'GET /leads': (url: URL) => pageOf(leads, url),
  'GET /leads/summary': summary,
  'GET /leads/sources': sources,
  'GET /employees': employees,
  'GET /pricing/lead-estimates': totals,
  'GET /activity': activity,
  ...over,
})

const mount = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <LeadsScreen />
    </QueryClientProvider>
  )
}

const asEmployee = () => {
  session.user = { id: USER_RENEE, role: 'employee' }
}
const asOwner = () => {
  session.user = { id: USER_RENEE, role: 'owner' }
}

beforeEach(() => {
  desktop(true)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  session.user = null
})

const firstRow = () => within(screen.getByRole('table')).getAllByRole('row')[1]!

describe('the leads screen assign controls', () => {
  test('an employee session draws the table actions without Assign, even with a lead selected', async () => {
    asEmployee()
    const calls = stubApi(routes())
    const user = userEvent.setup()
    mount()
    await screen.findByText('Dwight Okafor')
    await user.click(within(firstRow()).getByRole('checkbox'))
    expect(screen.getByRole('button', { name: 'Export' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Assign' })).toBeNull()
    expect(callsTo(calls, 'GET', '/leads/assignees')).toEqual([])
  })

  test('an owner session draws Assign, enabled by a selection', async () => {
    asOwner()
    stubApi(routes())
    const user = userEvent.setup()
    mount()
    await screen.findByText('Dwight Okafor')
    await user.click(within(firstRow()).getByRole('checkbox'))
    const assign = screen.getByRole('button', { name: 'Assign' })
    expect(assign.hasAttribute('disabled')).toBe(false)
  })
})

describe('the New lead drawer assignee', () => {
  const open = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'New lead' }))
    return await screen.findByRole('dialog')
  }

  test('an employee session draws the New lead drawer with no Assigned to select', async () => {
    asEmployee()
    stubApi(routes())
    mount()
    const drawer = await open()
    expect(within(drawer).getByLabelText('Name')).toBeTruthy()
    expect(within(drawer).queryByRole('combobox', { name: 'Assigned to' })).toBeNull()
  })

  test('a lead an employee creates is posted with no assigned_to_id at all', async () => {
    asEmployee()
    const calls = stubApi(routes({ 'POST /leads': lead(LEAD_A) }))
    mount()
    const drawer = await open()
    fireEvent.change(within(drawer).getByLabelText('Name'), { target: { value: 'Walk In' } })
    fireEvent.click(within(drawer).getByRole('button', { name: 'Create lead' }))
    await waitFor(() => expect(callsTo(calls, 'POST', '/leads')).toHaveLength(1))
    const body = callsTo(calls, 'POST', '/leads')[0]!.body as Record<string, unknown>
    expect(body.name).toBe('Walk In')
    expect('assigned_to_id' in body).toBe(false)
  })

  test('an owner may choose who a new lead goes to', async () => {
    asOwner()
    stubApi(routes())
    mount()
    const drawer = await open()
    expect(within(drawer).getByRole('combobox', { name: 'Assigned to' })).toBeTruthy()
  })
})

// The filter bar's Assigned to select picks who a list is about. An employee's
// list holds only their own leads whatever they pick (the API scopes it), so
// the bar offers them no colleague and never asks for one.
describe('the leads filter bar Assigned to', () => {
  const lastList = (calls: ReturnType<typeof stubApi>) =>
    calls
      .filter((c) => c.method === 'GET' && c.url.pathname.replace(/^\/api/, '') === '/leads')
      .at(-1)!

  test('an employee session is offered no colleague and the list is never filtered to one', async () => {
    asEmployee()
    const calls = stubApi(routes())
    mount()
    await screen.findByText('Dwight Okafor')
    const select = screen.queryByRole('combobox', { name: 'Assigned to' })
    if (select) {
      fireEvent.keyDown(select, { key: 'Enter' })
      const offered = screen.queryAllByRole('option').map((option) => option.textContent ?? '')
      expect(offered.filter((label) => label.includes('Jacob'))).toEqual([])
    }
    expect([null, USER_RENEE]).toContain(lastList(calls).url.searchParams.get('assigned_to'))
  })

  test('an owner session is offered every colleague', async () => {
    asOwner()
    stubApi(routes())
    mount()
    await screen.findByText('Dwight Okafor')
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Assigned to' }), { key: 'Enter' })
    expect(await screen.findByRole('option', { name: 'Jacob' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Renee' })).toBeTruthy()
  })
})
