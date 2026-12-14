import { SIGNED_IN_ROLES, STAFF_ROLES } from '@/shared/utils/roles'

type RouteConfig = {
  path: string
  roles: string[]
  seoIndex: boolean
}

export const protectedRoutes: Record<string, RouteConfig> = {
  signIn: { path: '/auth/sign-in', roles: [], seoIndex: false },
  signInEmail: { path: '/auth/sign-in/email', roles: [], seoIndex: false },
  signUp: { path: '/auth/sign-up', roles: [], seoIndex: false },
  verify: { path: '/auth/verify', roles: [], seoIndex: false },
  verifyStepUp: { path: '/auth/verify/step-up', roles: SIGNED_IN_ROLES, seoIndex: false },
  locked: { path: '/auth/locked', roles: [], seoIndex: false },
  sessionExpired: { path: '/auth/session-expired', roles: [], seoIndex: false },
  settingsEmail: { path: '/settings/email', roles: SIGNED_IN_ROLES, seoIndex: false },
  settingsEmailConfirmed: {
    path: '/settings/email/confirmed',
    roles: SIGNED_IN_ROLES,
    seoIndex: false,
  },
  settingsPhone: { path: '/settings/phone', roles: SIGNED_IN_ROLES, seoIndex: false },
  settingsPhoneConfirmed: {
    path: '/settings/phone/confirmed',
    roles: SIGNED_IN_ROLES,
    seoIndex: false,
  },
  admin: { path: '/admin', roles: STAFF_ROLES, seoIndex: false },
  adminOrders: { path: '/admin/orders', roles: STAFF_ROLES, seoIndex: false },
  adminLeads: { path: '/admin/leads', roles: STAFF_ROLES, seoIndex: false },
  adminPricing: { path: '/admin/pricing', roles: STAFF_ROLES, seoIndex: false },
  adminPricingSpots: { path: '/admin/pricing/spots', roles: STAFF_ROLES, seoIndex: false },
  adminPricingRates: { path: '/admin/pricing/rates', roles: STAFF_ROLES, seoIndex: false },
}

type R = (typeof protectedRoutes)[keyof typeof protectedRoutes]

export const isPublic = (r: R) => r.roles.length === 0 || r.roles.every((role) => !role?.trim?.())

export const shouldIndex = (r: R) => isPublic(r) && r.seoIndex
export const shouldDisallow = (r: R) => !shouldIndex(r)

export const nonIndexablePaths = () =>
  Object.values(protectedRoutes)
    .filter(shouldDisallow)
    .map((r) => r.path)
