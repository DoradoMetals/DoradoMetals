import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { screen, within } from '@testing-library/react'

import { LEAD_A, NOW, USER_RENEE, desktop, stubApi } from '../../tests/fixtures'
import { dwight, leadRoutes, mountLead } from './screenFixtures'

// Rulings 155 and 156: assigning and reassigning is the owner's. The API
// answers 403 to an employee's PATCH of assigned_to_id, so the lead header
// shows the assignee as text to an employee and offers the select to an
// owner. The role comes from the session the shell reads it from
// (useGetSession).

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
  usePathname: () => `/admin/leads/${LEAD_A}`,
  useSearchParams: () => new URLSearchParams(),
}))

const header = () => screen.getByTestId('lead-header')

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

const assigned = { ...dwight, assigned_to_id: USER_RENEE }

describe('the lead header assignee', () => {
  test('an employee session draws the header with the assignee as text and no Assigned to select', async () => {
    session.user = { id: USER_RENEE, role: 'employee' }
    stubApi(leadRoutes({ [`GET /leads/${LEAD_A}`]: assigned }))
    mountLead()
    await screen.findByRole('heading', { name: 'Dwight Okafor', level: 1 })
    const h = within(header())
    expect(h.queryByRole('combobox', { name: 'Assigned to' })).toBeNull()
    expect((await h.findAllByText(/Renee/)).length).toBeGreaterThan(0)
  })

  test('an owner session draws the Assigned to select, showing the assignee', async () => {
    session.user = { id: USER_RENEE, role: 'owner' }
    stubApi(leadRoutes({ [`GET /leads/${LEAD_A}`]: assigned }))
    mountLead()
    await screen.findByRole('heading', { name: 'Dwight Okafor', level: 1 })
    const select = within(header()).getByRole('combobox', { name: 'Assigned to' })
    expect(select.textContent).toContain('Renee')
  })
})
