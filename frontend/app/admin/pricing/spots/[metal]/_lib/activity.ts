import type { SpotActivity, SpotSourceRead } from '@dorado/contracts'

import { capitalize, formatMoney } from '../../../_lib'
import { sourceName } from '../../_lib'

export function activityTitle(entry: SpotActivity, sources: SpotSourceRead[]): string {
  if (entry.kind === 'lock') {
    return `${entry.reference ?? 'An order'} locked at ${formatMoney(entry.bid ?? entry.ask)}`
  }
  if (entry.kind === 'unlock') return `${entry.reference ?? 'An order'} released`
  if (entry.kind === 'source') {
    return [sourceName(sources, entry.source_id), entry.event, entry.detail]
      .filter(Boolean)
      .join(' ')
  }
  if (entry.kind === 'rate') {
    const field = (entry.field ?? '').replace(/_pct$/, '')
    return `${capitalize(entry.event)}: ${field} ${entry.old_value ?? '—'} to ${entry.new_value ?? '—'}`
  }
  const to = entry.new_value ? ` to ${entry.new_value}` : ''
  const on = entry.source_id ? ` on ${sourceName(sources, entry.source_id)}` : ''
  return `${capitalize(entry.event)}${to}${on}`
}

export const RANGE_TITLES = {
  '1D': 'today',
  '1W': 'last 7 days',
  '1M': 'this month',
  '1Y': 'this year',
}
