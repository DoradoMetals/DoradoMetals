import { attempt } from '#shared/attempt.ts'
import withTransaction from '#shared/db/withTransaction.ts'
import * as assignments from '#crm/assignments/service.ts'

// Ruling 156: a customer who signs up goes through the customer rule. It runs
// after better-auth commits the user, on its own transaction, and a failure
// never fails the sign-up: an unassigned customer is still a customer, and
// an owner can assign them by hand. An anonymous visitor is not a customer.
export async function assignNewCustomer(user_id: string, anonymous: boolean): Promise<void> {
  if (anonymous) return
  await attempt('auth.assignNewCustomer', () =>
    withTransaction(async (tx) => await assignments.autoAssign('customer', user_id, tx))
  )
}
