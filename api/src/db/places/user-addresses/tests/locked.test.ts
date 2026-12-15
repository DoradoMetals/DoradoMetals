import { test, afterAll, beforeAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { LOCKS } from '#shared/testing/locks.ts'
import { rollbackIn } from '#shared/testing/rollback.ts'
import { aUser, anAddress, anOrder } from '#shared/testing/builders/index.ts'
import {
  HOLDS,
  PARCEL_HOLDS,
  aDraftNaming,
  aPlacedOrder,
  aPlacedOrderHolding,
  cancelled,
  completed,
  namingWithoutOwner,
  parcelColumn,
  readyToPay,
  throughService,
} from '#shared/testing/address-lock.ts'
import * as userAddresses from '#db/places/user-addresses/repo.ts'

beforeAll(async () => {
  assert.equal(
    new Date().getTimezoneOffset(),
    0,
    'these tests require TZ=UTC - run them with `pnpm --filter @dorado/api test`'
  )
})
afterAll(async () => {
  await pool.end()
})

const inRollback = rollbackIn({
  lock: [LOCKS.ADDRESSES, LOCKS.ORDERS, LOCKS.FULFILLMENTS, LOCKS.USERS],
})

const lockedOf = async (c: PoolClient, user_id: string, address_id: string): Promise<boolean> => {
  const [entry] = await userAddresses.view(user_id, address_id, c)
  assert.ok(entry, `address ${address_id} is not in the book`)
  return entry.locked
}

for (const hold of PARCEL_HOLDS) {
  test(`${hold}: an address a parcel of an order in work names is locked`, async () => {
    await inRollback(async (c) => {
      const w = await aPlacedOrderHolding(c, hold, throughService(c))
      assert.equal(await parcelColumn(c, w.fulfillment_id, hold), w.held.id)

      assert.equal(await lockedOf(c, w.customer.id, w.held.id), true, `a ${hold} address is free`)
      assert.equal(await lockedOf(c, w.customer.id, w.source.id), true, 'the order source is free')
      assert.equal(
        await lockedOf(c, w.customer.id, w.spare.id),
        false,
        'an unused address is locked'
      )
    })
  })
}

test('recipient: an address the outbound parcel of a sale in work names is locked', async () => {
  await inRollback(async (c) => {
    const w = await aPlacedOrderHolding(c, 'recipient', throughService(c), { direction: 'sale' })
    assert.equal(await parcelColumn(c, w.fulfillment_id, 'recipient'), w.held.id)

    assert.equal(await lockedOf(c, w.customer.id, w.held.id), true)
    assert.equal(await lockedOf(c, w.customer.id, w.spare.id), false)
  })
})

for (const hold of HOLDS) {
  test(`${hold}: the address is free once the order is Completed`, async () => {
    await inRollback(async (c) => {
      const w = await aPlacedOrderHolding(c, hold, throughService(c))
      assert.equal(
        await lockedOf(c, w.customer.id, w.held.id),
        true,
        'the order in work does not lock'
      )

      await completed(c, w.order)

      assert.equal(await lockedOf(c, w.customer.id, w.held.id), false)
    })
  })
}

for (const hold of HOLDS) {
  test(`${hold}: the address is free once the order is Cancelled`, async () => {
    await inRollback(async (c) => {
      const w = await aPlacedOrderHolding(c, hold, throughService(c))
      assert.equal(
        await lockedOf(c, w.customer.id, w.held.id),
        true,
        'the order in work does not lock'
      )

      await cancelled(c, w.order)

      assert.equal(await lockedOf(c, w.customer.id, w.held.id), false)
    })
  })
}

for (const hold of PARCEL_HOLDS) {
  test(`${hold}: an address a draft names is not locked`, async () => {
    await inRollback(async (c) => {
      const d = await aDraftNaming(c, hold, throughService(c))
      assert.equal(await parcelColumn(c, d.fulfillment_id, hold), d.held.id)
      const { rows } = await c.query(
        `SELECT 1 FROM fulfillments.fulfillments WHERE id = $1 AND order_id IS NULL`,
        [d.fulfillment_id]
      )
      assert.equal(rows.length, 1, 'the draft belongs to an order')

      assert.equal(await lockedOf(c, d.customer.id, d.held.id), false)
    })
  })
}

test('source: the source address of an order in work is locked', async () => {
  await inRollback(async (c) => {
    const w = await aPlacedOrderHolding(c, 'source', throughService(c))

    assert.equal(await lockedOf(c, w.customer.id, w.held.id), true)
    assert.equal(await lockedOf(c, w.customer.id, w.spare.id), false)
  })
})

test("source: another customer's order in work does not lock the address", async () => {
  await inRollback(async (c) => {
    const customer = await aUser(c)
    const stranger = await aUser(c)
    const mine = await anAddress(c, customer)
    await anOrder(c, stranger, { direction: 'purchase' }).withLots(1).withAddress(mine)

    assert.equal(await lockedOf(c, customer.id, mine.id), false)
  })
})

for (const hold of PARCEL_HOLDS) {
  test(`${hold}: a parcel of another customer's order in work does not lock the address`, async () => {
    await inRollback(async (c) => {
      const customer = await aUser(c)
      const stranger = await aUser(c)
      const mine = await anAddress(c, customer)
      const theirs = await anAddress(c, stranger)
      const placed = await aPlacedOrder(c, stranger, theirs, { hold })
      await namingWithoutOwner(c, placed.fulfillment_id, hold, mine.id)
      assert.equal(await parcelColumn(c, placed.fulfillment_id, hold), mine.id)

      assert.equal(await lockedOf(c, customer.id, mine.id), false)
    })
  })
}

for (const hold of PARCEL_HOLDS) {
  test(`${hold}: a parcel with no owner of its own locks the address for the customer of its order`, async () => {
    await inRollback(async (c) => {
      const customer = await aUser(c)
      const source = await anAddress(c, customer, { default_shipping: false })
      const held = await anAddress(c, customer, { default_shipping: false })
      const placed = await aPlacedOrder(c, customer, source, { hold })
      await namingWithoutOwner(c, placed.fulfillment_id, hold, held.id)

      assert.equal(await lockedOf(c, customer.id, held.id), true)
    })
  })
}

test('shipper: an order in work locks the address after its parcel has arrived and awaits payment', async () => {
  await inRollback(async (c) => {
    const w = await aPlacedOrderHolding(c, 'shipper', throughService(c))
    await readyToPay(c, w.order)

    assert.equal(await lockedOf(c, w.customer.id, w.held.id), true)
    assert.equal(await lockedOf(c, w.customer.id, w.source.id), true)
  })
})

test('shipper: an address a Completed order held and an order in work names is locked', async () => {
  await inRollback(async (c) => {
    const w = await aPlacedOrderHolding(c, 'shipper', throughService(c))
    const done = await aPlacedOrder(c, w.customer, w.held)
    await completed(c, done.order)

    assert.equal(await lockedOf(c, w.customer.id, w.held.id), true)
  })
})
