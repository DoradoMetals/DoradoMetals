import { describe, expect, test } from 'vitest'

import {
  adjustmentAmount,
  adjustmentExpiry,
  adjustmentWindow,
  easternInstant,
  formatAgo,
  formatChange,
  sourceName,
} from '../_lib'

describe('spot formatters', () => {
  test('a change shows its sign only when asked', () => {
    expect(formatChange(-12.1, -1.24, false)).toBe('$12.10 (1.24%)')
    expect(formatChange(18.4, 0.76, true)).toBe('+$18.40 (0.76%)')
    expect(formatChange(null, null, true)).toBe('—')
  })

  test('an adjustment reads in its own unit', () => {
    const base = { mode: 'adjust', unit: 'percent', bid_amount: -0.2, ask_amount: -0.2 }
    expect(adjustmentAmount(base)).toBe('-0.20%')
    expect(adjustmentAmount({ ...base, unit: 'dollars', bid_amount: -2.5, ask_amount: -2.5 })).toBe(
      '-$2.50'
    )
    expect(adjustmentAmount({ ...base, mode: 'freeze' })).toBe('Frozen')
    expect(adjustmentExpiry({ expires_at_market_open: true, expires_at_resolved: null })).toBe(
      'Expires at market open'
    )
  })

  test('time since a tick', () => {
    const now = Date.parse('2026-10-14T12:00:00Z')
    expect(formatAgo('2026-10-14T11:59:46Z', now)).toBe('14s ago')
    expect(formatAgo('2026-10-14T11:48:00Z', now)).toBe('12 min ago')
    expect(formatAgo(null, now)).toBe('never')
  })

  test('a source reads by its name, an expired adjustment by its window', () => {
    const sources = [{ id: 'nfusion', name: 'nFusion Solutions' }]
    expect(sourceName(sources, 'nfusion')).toBe('nFusion Solutions')
    expect(sourceName(sources, 'unlisted-feed')).toBe('unlisted-feed')
    expect(
      adjustmentWindow({
        updated_at: '2026-09-09T10:12:00Z',
        expires_at_resolved: '2026-09-09T16:40:00Z',
      })
    ).toBe('Sep 9, 5:12 AM - Sep 9, 11:40 AM')
  })

  test('a picked day and time are read in Eastern time', () => {
    expect(easternInstant(new Date(2026, 5, 22), '08:30')).toBe('2026-06-22T12:30:00.000Z')
    expect(easternInstant(new Date(2026, 11, 1), '08:30')).toBe('2026-12-01T13:30:00.000Z')
  })
})
