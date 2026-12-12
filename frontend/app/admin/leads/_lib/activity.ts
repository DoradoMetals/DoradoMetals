import {
  Calculator,
  CircleDot,
  ClipboardList,
  Cog,
  File,
  Mail,
  MessageSquare,
  Phone,
  type LucideIcon,
} from '@dorado/icons'

export const ACTIVITY_ICONS: Record<string, LucideIcon> = {
  note: File,
  call: Phone,
  contacted: Phone,
  text: MessageSquare,
  responded: MessageSquare,
  email: Mail,
  estimate_item: Calculator,
  assigned: ClipboardList,
  created: CircleDot,
  converted: CircleDot,
  consent: CircleDot,
  credit: CircleDot,
}

export const SYSTEM_ICON: LucideIcon = Cog

export const ACTIVITY_KINDS = Object.keys(ACTIVITY_ICONS)

export function activityIcon(entry: { kind: string }): LucideIcon {
  return ACTIVITY_ICONS[entry.kind] ?? SYSTEM_ICON
}

export const ACTIVITY_WINDOW_DAYS = 7

const WINDOWS = [7, 30, 90, 365]

const LIMITS: Record<number, number> = { 7: 50, 30: 150, 90: 300, 365: 500 }

export function activityLimit(days: number): number {
  return LIMITS[days] ?? 500
}

export function widerWindow(days: number): number | null {
  return WINDOWS.find((step) => step > days) ?? null
}
