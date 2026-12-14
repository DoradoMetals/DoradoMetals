import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { Conflict } from '#shared/errors.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aPayout, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { aSessionRow } from '#accounts/auth/tests/harness.ts'
import * as detailsRepo from '#db/payments/details/repo.ts'
import * as methods from '#db/payments/methods/repo.ts'
import * as payoutMethods from '#db/orders/payout-methods/repo.ts'
import * as transfers from '#db/payments/transfers/repo.ts'
import * as ordersService from '#orders/service.ts'
import { patchDetails } from '#transactions/details/service.ts'
import * as payouts from '#transactions/payouts/service.ts'

// A payout transfer stands when any payout row of the order is past Not sent and
// Failed. A Sent payout still stands after a later row is opened with an
// override, so the newest row is not the one to read.

afterAll(async () => {
  await pool.end()
})

const TOTAL = 1234.56
const OVERRIDE_REASON = 'staff checked this with the customer by phone'
const LOCK = [LOCKS.USERS, LOCKS.ORDERS]
const isConflict = (error: unknown) => error instanceof Conflict

// A purchase with a finalized total, paid out by the given method.
async function aPurchaseWithPayout(c: PoolClient, method: string) {
  const customer = await aUser(c, { funds: 0 })
  const order = await anOrder(c, customer, { direction: 'purchase' })
    .withLots(1)
    .withSpots()
    .withTotals({ total: TOTAL })
  const account = await aPayout(c, customer, { method, order })
  return { customer, order, account }
}

// The row is written an hour back. The rows of one test share a transaction, and
// so a time, and "the newest row" would be left to the order of their ids.
async function aSentPayout(c: PoolClient, order_id: string, customer_id: string) {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO payments.transfers
            (order_id, kind, rail, state, amount, counterparty_user_id, provider, provider_ref,
             reference, created_at)
     VALUES ($1, 'payout', 'ACH', 'Sent', $2, $3, 'moov', 'xfer_test_sent', 'PO-1',
             now() - interval '1 hour')
     RETURNING id`,
    [order_id, TOTAL, customer_id],
    c
  )
  return rows[0]!
}

// A later payout row, opened with a reason and a fresh session beside the one
// that was sent. It is the newest row of the order and it is Not sent.
async function aLaterRowBesideTheSentOne(c: PoolClient, order_id: string) {
  const later = await payouts.openPayout(
    { order_id, rail: 'ACH', override_reason: OVERRIDE_REASON },
    await aSessionRow(c, TEST_ACTOR.id, 0)
  )
  assert.equal(later.state, 'Not sent')
  const newest = await transfers.getForOrder(order_id, 'payout', c)
  assert.equal(newest?.id, later.id, 'the later row is not the newest row of the order')
  return later
}

const creditsOf = async (c: PoolClient, order_id: string): Promise<number> =>
  (
    await query<{ n: number }>(
      `SELECT count(*)::int AS n FROM payments.ledger WHERE order_id = $1 AND type = 'Credit'`,
      [order_id],
      c
    )
  ).rows[0]!.n

test('a Sent payout still stands after a later row is opened with an override: adding funds with no reason is refused', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order } = await aPurchaseWithPayout(c, 'DORADO_ACCOUNT')
      await aSentPayout(c, order.id, customer.id)
      await aLaterRowBesideTheSentOne(c, order.id)

      await assert.rejects(
        async () => await ordersService.addFunds(order.id),
        isConflict,
        'funds were added beside a Sent payout, because a later row was Not sent'
      )
      assert.equal(await creditsOf(c, order.id), 0)

      await ordersService.addFunds(
        order.id,
        { override_reason: OVERRIDE_REASON },
        await aSessionRow(c, TEST_ACTOR.id, 0)
      )
      assert.equal(await creditsOf(c, order.id), 1, 'the override did not credit')
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test('a Sent payout still stands after a later row is opened with an override: the method of the payout details is not changed', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order, account } = await aPurchaseWithPayout(c, 'ACH')
      await aSentPayout(c, order.id, customer.id)
      await aLaterRowBesideTheSentOne(c, order.id)
      const ach = await methods.findByType('purchase', 'ACH', c)

      await assert.rejects(
        async () => await patchDetails(account.id, { method: 'WIRE' }),
        isConflict,
        'the method changed beside a Sent payout, because a later row was Not sent'
      )

      assert.equal((await detailsRepo.getOne(account.id, c))?.method_id, ach?.id)
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test('a payout row that is Not sent beside a row that is Failed does not stand', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order, account } = await aPurchaseWithPayout(c, 'ACH')
      const failed = await aSentPayout(c, order.id, customer.id)
      await transfers.update(failed.id, { state: 'Failed', failure_reason: 'R01' }, {}, c)
      await payouts.openPayout({ order_id: order.id, rail: 'ACH' })
      const wire = await methods.findByType('purchase', 'WIRE', c)

      const written = await patchDetails(account.id, { method: 'WIRE' })

      assert.equal(written.method_id, wire?.id)
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test('a Sent payout still stands after a later row is opened with an override: choosing one payout method is refused with 409 and the methods do not change', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order, account } = await aPurchaseWithPayout(c, 'ACH')
      await aSentPayout(c, order.id, customer.id)
      await aLaterRowBesideTheSentOne(c, order.id)
      const ach = await methods.findByType('purchase', 'ACH', c)
      const wire = await methods.findByType('purchase', 'WIRE', c)

      await assert.rejects(
        async () =>
          await ordersService.setPayoutMethods(order.id, { methods: [{ method_id: wire!.id }] }),
        isConflict,
        'one method was chosen beside a Sent payout, because a later row was Not sent'
      )

      assert.deepEqual(await payoutMethods.forOrder(order.id, c), [])
      assert.equal((await detailsRepo.getOne(account.id, c))?.method_id, ach?.id)
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test('a Sent payout still stands after a later row is opened with an override: a split of the payout is refused with 409 and the methods do not change', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order, account } = await aPurchaseWithPayout(c, 'ACH')
      const dorado = await methods.findByType('purchase', 'DORADO_ACCOUNT', c)
      const ach = await methods.findByType('purchase', 'ACH', c)
      await payoutMethods.create(order.id, { method_id: dorado!.id, amount: 400 }, c)
      await payoutMethods.create(order.id, { method_id: ach!.id, amount: 834.56 }, c)
      const before = await payoutMethods.forOrder(order.id, c)
      await aSentPayout(c, order.id, customer.id)
      await aLaterRowBesideTheSentOne(c, order.id)

      await assert.rejects(
        async () =>
          await ordersService.setPayoutMethods(order.id, {
            methods: [
              { method_id: dorado!.id, amount: 500 },
              { method_id: ach!.id, amount: 734.56 },
            ],
          }),
        isConflict,
        'a split was changed beside a Sent payout, because a later row was Not sent'
      )

      assert.deepEqual(await payoutMethods.forOrder(order.id, c), before)
      assert.equal((await detailsRepo.getOne(account.id, c))?.method_id, ach?.id)
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})
