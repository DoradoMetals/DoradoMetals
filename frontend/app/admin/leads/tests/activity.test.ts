import { describe, expect, it } from 'vitest'

import {
  CircleDot,
  ClipboardList,
  Calculator,
  Cog,
  File,
  Mail,
  MessageSquare,
  Phone,
} from '@dorado/icons'

import {
  ACTIVITY_ICONS,
  ACTIVITY_KINDS,
  ACTIVITY_WINDOW_DAYS,
  SYSTEM_ICON,
  activityIcon,
  activityLimit,
  widerWindow,
} from '../_lib'

const TIMELINE_KINDS = [
  'created',
  'assigned',
  'call',
  'text',
  'email',
  'note',
  'consent',
  'estimate_item',
  'converted',
  'contacted',
  'responded',
  'credit',
]

describe('activity kinds and icons', () => {
  it('lists every crm.timeline_kinds key', () => {
    expect([...ACTIVITY_KINDS].sort()).toEqual([...TIMELINE_KINDS].sort())
  })

  it('every kind has an icon', () => {
    for (const kind of TIMELINE_KINDS) expect(ACTIVITY_ICONS[kind], kind).toBeTruthy()
  })

  it('each kind takes the glyph of its Activity Item variant (People 645:145)', () => {
    expect(ACTIVITY_ICONS.note).toBe(File)
    expect(ACTIVITY_ICONS.call).toBe(Phone)
    expect(ACTIVITY_ICONS.contacted).toBe(Phone)
    expect(ACTIVITY_ICONS.text).toBe(MessageSquare)
    expect(ACTIVITY_ICONS.responded).toBe(MessageSquare)
    expect(ACTIVITY_ICONS.email).toBe(Mail)
    expect(ACTIVITY_ICONS.estimate_item).toBe(Calculator)
    expect(ACTIVITY_ICONS.assigned).toBe(ClipboardList)
    for (const status of ['created', 'converted', 'consent', 'credit'])
      expect(ACTIVITY_ICONS[status], status).toBe(CircleDot)
    expect(SYSTEM_ICON).toBe(Cog)
  })

  it('the kind glyph wins over a missing actor; the cog is only for a kind with none', () => {
    expect(activityIcon({ kind: 'email' })).toBe(Mail)
    expect(activityIcon({ kind: 'note' })).toBe(File)
    expect(activityIcon({ kind: 'something_new' })).toBe(Cog)
  })
})

describe('the activity window', () => {
  it('defaults to the last 7 days', () => {
    expect(ACTIVITY_WINDOW_DAYS).toBe(7)
  })

  it('View more widens 7 to 30 to 90 to 365, then stops', () => {
    expect(widerWindow(7)).toBe(30)
    expect(widerWindow(30)).toBe(90)
    expect(widerWindow(90)).toBe(365)
    expect(widerWindow(365)).toBeNull()
  })

  it('the row limit grows with the window', () => {
    expect([7, 30, 90, 365].map(activityLimit)).toEqual([50, 150, 300, 500])
  })
})
