// The staff ladder (ruling 155): an owner sees everything, an employee what
// is assigned to them. Both are staff and both use the admin surface; the
// API decides what each one sees and may do.
export const STAFF_ROLES = ['employee', 'owner']
export const SIGNED_IN_ROLES = ['user', 'verified_user', ...STAFF_ROLES]

export const isStaff = (role: string | null | undefined): boolean =>
  role === 'employee' || role === 'owner'

export const isOwner = (role: string | null | undefined): boolean => role === 'owner'
