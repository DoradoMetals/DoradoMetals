import { checkouts, checkoutLots, fulfillmentPickups, shipments, userAddresses } from '#db'
import withTransaction from '#shared/db/withTransaction.ts'
import * as rules from '#checkout/rules.ts'
import { attempt } from '#shared/attempt.ts'
import type { Executor } from '#shared/db/executor.ts'
import { Direction } from '@dorado/contracts'
import type { Checkout, CheckoutAdoption, CheckoutAdoptionResult } from '@dorado/contracts'

export async function adoptAnonymousCheckout(
  anonymousUserId: string,
  userId: string,
  tx: Executor
): Promise<CheckoutAdoptionResult> {
  if (!anonymousUserId || !userId || anonymousUserId === userId) {
    return { adopted: [], addresses: 0, parcels: 0 }
  }
  return await adopt(anonymousUserId, userId, tx)
}

export const adoptAnonymousCheckoutQuietly = (
  anonymousUserId: string,
  userId: string
): Promise<CheckoutAdoptionResult | undefined> =>
  attempt("carry a visitor's basket onto their new account", () =>
    withTransaction((tx) => adoptAnonymousCheckout(anonymousUserId, userId, tx))
  )

async function adopt(
  anonymousUserId: string,
  userId: string,
  client: Executor
): Promise<CheckoutAdoptionResult> {
  const visitors = await lockEach(anonymousUserId, Direction.options, client)
  const accounts = await lockEach(
    userId,
    visitors.map((visitor) => visitor.direction),
    client
  )

  await checkouts.deferAddressOwnership(client)
  await shipments.deferAddressOwnership(client)
  await fulfillmentPickups.deferAddressOwnership(client)

  const addresses = await userAddresses.reassign(anonymousUserId, userId, client)
  const parcels =
    (await shipments.reassignOwner(anonymousUserId, userId, client)) +
    (await fulfillmentPickups.reassignOwner(anonymousUserId, userId, client))

  const moved: CheckoutAdoption[] = []
  for (const visitor of visitors) {
    const mine = accounts.find((row) => row.direction === visitor.direction)

    if (!mine) {
      const rekeyed = await checkouts.reassign(visitor.id, userId, client)
      rules.assertRekeyed(rekeyed, visitor.id, userId)
      moved.push({
        direction: visitor.direction,
        outcome: 'moved',
        checkout_id: visitor.id,
        replaced: 0,
      })
      continue
    }

    const patch = rules.mergeChoices(visitor, mine)
    if (Object.keys(patch).length > 0) await checkouts.update(mine.id, patch, client)

    let replaced = 0
    const lines = await checkoutLots.listFor(visitor.id, client)
    if (lines.length > 0) {
      replaced = await checkoutLots.removeFor(mine.id, client)
      const carried = await checkoutLots.reassign(visitor.id, mine.id, client)
      rules.assertLinesCarried(carried, lines.length, visitor.id)
    }

    const removed = await checkouts.remove(visitor.id, client)
    rules.assertVisitorRowGone(removed, visitor.id, mine.id)
    moved.push({
      direction: visitor.direction,
      outcome: 'merged',
      checkout_id: mine.id,
      replaced,
    })
  }

  return { adopted: moved, addresses, parcels }
}

async function lockEach(
  user_id: string,
  directions: readonly Direction[],
  client: Executor
): Promise<Checkout[]> {
  const held: Checkout[] = []
  for (const direction of directions) {
    const row = await checkouts.lockFor(user_id, direction, client)
    if (row) held.push(row)
  }
  return held
}
