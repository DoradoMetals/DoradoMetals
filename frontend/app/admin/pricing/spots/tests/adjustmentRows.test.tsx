import { describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { SpotAdjustmentRead } from '@dorado/contracts'

vi.mock('@dorado/client', async (original) => ({
  ...(await original<typeof import('@dorado/client')>()),
  useUserNames: () => ({ data: [] }),
}))

import { AdjustmentRows } from '../_components'

const row: SpotAdjustmentRead = {
  metal_id: 'Gold',
  source_id: 'nfusion',
  bid_amount: -1,
  ask_amount: 1,
  unit: 'percent',
  reason: 'moved',
  expires_at: null,
  expires_at_market_open: true,
  created_at: '2026-12-12T10:00:00Z',
  updated_at: '2026-12-12T10:00:00Z',
  created_by: 'x',
  updated_by: 'x',
  created_by_id: null,
  updated_by_id: null,
  mode: 'adjust',
  frozen_bid: null,
  frozen_ask: null,
  scope: 'Active',
  expires_at_resolved: null,
  expired: false,
}

describe('AdjustmentRows showMetal', () => {
  test('shows the metal name by default', () => {
    render(<AdjustmentRows adjustments={[row]} sources={[]} onRemove={() => {}} />)
    expect(screen.getAllByText('Gold').length).toBeGreaterThan(0)
  })

  test('showMetal={false} leaves the metal name out and keeps the rest of the row', () => {
    render(
      <AdjustmentRows adjustments={[row]} sources={[]} showMetal={false} onRemove={() => {}} />
    )
    expect(screen.queryByText('Gold')).toBeNull()
    expect(screen.getByText('Active')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy()
  })
})
