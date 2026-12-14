import { describe, expect, test } from 'vitest'

import { isOwner, isStaff } from '@/shared/utils/roles'
import { ADMIN_LANDING, CUSTOMER_LANDING, landingFor } from '@/shared/utils/returnTo'

// Ruling 155: employee and owner are staff; admin is retired by migration 311.
describe('the staff roles', () => {
  test('an employee and an owner are staff; nobody else is', () => {
    expect(isStaff('employee')).toBe(true)
    expect(isStaff('owner')).toBe(true)
    for (const role of ['admin', 'user', 'verified_user', null, undefined]) {
      expect(isStaff(role)).toBe(false)
    }
  })

  test('only an owner is an owner', () => {
    expect(isOwner('owner')).toBe(true)
    expect(isOwner('employee')).toBe(false)
    expect(isOwner('admin')).toBe(false)
  })

  test('staff land on the admin surface, a customer on the site', () => {
    expect(landingFor('employee')).toBe(ADMIN_LANDING)
    expect(landingFor('owner')).toBe(ADMIN_LANDING)
    expect(landingFor('admin')).toBe(CUSTOMER_LANDING)
    expect(landingFor('user')).toBe(CUSTOMER_LANDING)
  })
})
