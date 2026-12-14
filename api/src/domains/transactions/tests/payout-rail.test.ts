import { test, beforeEach, afterEach, afterAll, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { Conflict, Forbidden, Invalid } from '#shared/errors.ts'
import { aLedgerEntry, aPayout, aTag, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { aSessionRow } from '#accounts/auth/tests/harness.ts'
import { STEP_UP_FRESH_SECONDS } from '#accounts/auth/rules.ts'
import * as fake from '#providers/moov/fake.ts'
import * as bankLinks from '#db/payments/bank-links/repo.ts'
import * as detailsRepo from '#db/payments/details/repo.ts'
import * as methods from '#db/payments/methods/repo.ts'
import * as payoutMethods from '#db/orders/payout-methods/repo.ts'
import * as transfers from '#db/payments/transfers/repo.ts'
import * as ordersService from '#orders/service.ts'
import * as banks from '#transactions/banks/service.ts'
import { patchDetails } from '#transactions/details/service.ts'
import * as payouts from '#transactions/payouts/service.ts'
import { transferKeyFor } from '#transactions/rails/rules.ts'
import * as rails from '#transactions/rails/service.ts'

process.env.MOOV_ACCOUNT_ID = 'acct_platform'
process.env.MOOV_WALLET_PAYMENT_METHOD_ID = 'pm_wallet'

beforeEach(() => fake.reset())
afterEach(() => {
  vi.restoreAllMocks()
})
afterAll(async () => {
  await pool.end()
})

async function aPurchase(c: PoolClient, user_id: string, total: number): Promise<string> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO orders.orders (direction, number, user_id)
     VALUES ('purchase', nextval('orders.purchase_number_seq'), $1) RETURNING id`,
    [user_id],
    c
  )
  const id = rows[0]!.id
  await query(
    `INSERT INTO orders.transactions (order_id, total, post_charges_amount) VALUES ($1, $2, $2)`,
    [id, total],
    c
  )
  return id
}

async function aVerifiedAccount(c: PoolClient, user_id: string) {
  return await bankLinks.create(
    {
      user_id,
      provider: 'moov',
      moov_account_id: 'acct_customer',
      moov_bank_account_id: 'bank_1',
      payment_method_id: 'pm_customer',
      rail: 'ACH',
      holder_name: 'Test Holder',
      bank_name: 'Test Bank',
      last_four: '4321',
      status: 'verified',
      linked_by: 'plaid',
    },
    c
  )
}

test('a payout runs Not sent -> Processing -> Sent, moved by the row then the webhook', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aPurchase(c, user.id, 1200.5)
      const link = await aVerifiedAccount(c, user.id)

      const opened = await payouts.openPayout({
        order_id: order,
        rail: 'ACH',
        bank_link_id: link.id,
      })
      assert.equal(opened.state, 'Not sent')
      assert.equal(Number(opened.amount), 1200.5)

      const sent = await payouts.sendPayout(opened.id)
      assert.equal(sent.state, 'Processing')
      assert.ok(sent.provider_ref, 'the provider reference was not written back')
      assert.equal(sent.provider, 'moov')
      assert.equal(fake.recorded().filter((call) => call.what === 'createTransfer').length, 1)

      fake.advance(sent.provider_ref as string, 'completed')
      const event = fake.eventFor(sent.provider_ref as string, 'completed')
      assert.equal(await rails.applyMoovEvent(event), true)

      const settled = await transfers.getOne(opened.id, c)
      assert.equal(settled?.state, 'Sent')
      assert.ok(settled?.completed_at, 'a settled payout records when it settled')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('the same webhook delivered twice moves the payout once', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aPurchase(c, user.id, 300)
      const link = await aVerifiedAccount(c, user.id)
      const opened = await payouts.openPayout({
        order_id: order,
        rail: 'ACH',
        bank_link_id: link.id,
      })
      const sent = await payouts.sendPayout(opened.id)
      const event = fake.eventFor(sent.provider_ref as string, 'completed')

      assert.equal(await rails.applyMoovEvent(event), true)
      assert.equal(await rails.applyMoovEvent(event), false)
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Sent')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a pending event arriving after the completed one does not undo it', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aPurchase(c, user.id, 300)
      const link = await aVerifiedAccount(c, user.id)
      const opened = await payouts.openPayout({
        order_id: order,
        rail: 'ACH',
        bank_link_id: link.id,
      })
      const sent = await payouts.sendPayout(opened.id)

      await rails.applyMoovEvent(fake.eventFor(sent.provider_ref as string, 'completed'))
      const late = fake.eventFor(sent.provider_ref as string, 'pending')
      assert.equal(await rails.applyMoovEvent(late), false)
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Sent')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a failed transfer is a state with a reason, not a silence', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aPurchase(c, user.id, 300)
      const link = await aVerifiedAccount(c, user.id)
      const opened = await payouts.openPayout({
        order_id: order,
        rail: 'ACH',
        bank_link_id: link.id,
      })
      const sent = await payouts.sendPayout(opened.id)

      const event = fake.eventFor(sent.provider_ref as string, 'failed', 'R01 insufficient funds')
      assert.equal(await rails.applyMoovEvent(event), true)

      const failed = await transfers.getOne(opened.id, c)
      assert.equal(failed?.state, 'Failed')
      assert.equal(failed?.failure_reason, 'R01 insufficient funds')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a wire is marked Sent by hand and keeps the reference the admin typed', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aPurchase(c, user.id, 40_000)
      const opened = await payouts.openPayout({ order_id: order, rail: 'WIRE' })
      assert.equal(opened.state, 'Not sent')

      const sent = await payouts.markSent(opened.id, 'FEDWIRE-20260906-01')
      assert.equal(sent.state, 'Sent')
      assert.equal(sent.provider, 'manual')
      assert.equal(sent.reference, 'FEDWIRE-20260906-01')
      assert.equal(
        fake.recorded().length,
        0,
        'a wire goes through the bank portal - no provider call belongs to it'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a payout with no verified account refuses rather than half-sending', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aPurchase(c, user.id, 300)
      const opened = await payouts.openPayout({ order_id: order, rail: 'ACH' })

      await assert.rejects(async () => await payouts.sendPayout(opened.id), /bank account/)
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Not sent')
      assert.equal(fake.recorded().length, 0)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a payout that is already Processing may not be sent again', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aPurchase(c, user.id, 300)
      const link = await aVerifiedAccount(c, user.id)
      const opened = await payouts.openPayout({
        order_id: order,
        rail: 'ACH',
        bank_link_id: link.id,
      })
      await payouts.sendPayout(opened.id)

      await assert.rejects(async () => await payouts.sendPayout(opened.id), /Processing/)
      assert.equal(fake.recorded().filter((call) => call.what === 'createTransfer').length, 1)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

// ---------------------------------------------------------------------------
// When money may leave. A call to Moov that ends with an unknown outcome
// leaves one standing transfer. Each door that moves money checks the order.
// The provider here is the recorder (no live call).
// ---------------------------------------------------------------------------

const UNKNOWN_REASON = 'provider outcome unknown - resend this row, do not open a new one'
const OVERRIDE_REASON = 'staff checked this with the customer by phone'
const TOTAL = 1234.56

const isConflict = (error: unknown) => error instanceof Conflict
const isForbidden = (error: unknown) => error instanceof Forbidden

const sentTransfers = () => fake.recorded().filter((call) => call.what === 'createTransfer')

// A session that was made now is fresh. A session made six minutes ago, with no
// step-up since, is not.
const freshSession = (c: PoolClient) => aSessionRow(c, TEST_ACTOR.id, 0)
const staleSession = (c: PoolClient) => aSessionRow(c, TEST_ACTOR.id, STEP_UP_FRESH_SECONDS + 60)

async function aSale(c: PoolClient, user_id: string, total: number): Promise<string> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO orders.orders (direction, number, user_id)
     VALUES ('sale', nextval('orders.sale_number_seq'), $1) RETURNING id`,
    [user_id],
    c
  )
  const id = rows[0]!.id
  await query(
    `INSERT INTO orders.transactions (order_id, total, post_charges_amount) VALUES ($1, $2, $2)`,
    [id, total],
    c
  )
  return id
}

async function cancelOrder(c: PoolClient, order_id: string): Promise<void> {
  await query(`UPDATE orders.orders SET cancelled_at = now() WHERE id = $1`, [order_id], c)
}

const creditsOf = async (c: PoolClient, order_id: string): Promise<number> =>
  (
    await query<{ n: number }>(
      `SELECT count(*)::int AS n FROM payments.ledger WHERE order_id = $1 AND type = 'Credit'`,
      [order_id],
      c
    )
  ).rows[0]!.n

const fundsOf = async (c: PoolClient, user_id: string): Promise<number> =>
  Number(
    (
      await query<{ funds: string }>(
        `SELECT coalesce(dorado_funds, 0) AS funds FROM auth.users WHERE id = $1`,
        [user_id],
        c
      )
    ).rows[0]!.funds
  )

const FUNDS_LOCKS = [LOCKS.USERS, LOCKS.ORDERS]

// A purchase with a finalized total, paid out by the given method. The method
// is a field of the payout details, as the order screen holds it.
async function aPurchaseWithPayout(c: PoolClient, method: string, total = TOTAL) {
  const customer = await aUser(c, { funds: 0 })
  const order = await anOrder(c, customer, { direction: 'purchase' })
    .withLots(1)
    .withSpots()
    .withTotals({ total })
  const payout = await aPayout(c, customer, { method, order })
  return { customer, order, payout }
}

// A payout transfer for the order, written in the state the test names.
async function aStandingPayout(
  c: PoolClient,
  order_id: string,
  customer_id: string,
  state: 'Not sent' | 'Failed' | 'Processing' | 'Sent',
  amount = TOTAL
) {
  const created = await transfers.create(
    {
      order_id,
      refining_order_id: null,
      kind: 'payout',
      rail: 'ACH',
      state,
      amount,
      counterparty_user_id: customer_id,
      details_id: null,
      bank_link_id: null,
      provider: null,
      provider_ref: null,
      reference: 'PO-1',
      idempotency_key: null,
      override_reason: null,
    },
    c
  )
  assert.ok(created, 'the payout transfer was not written')
  return created
}

async function anOpenedPayout(c: PoolClient) {
  const user = await aUser(c)
  const order = await aPurchase(c, user.id, 300)
  const link = await aVerifiedAccount(c, user.id)
  const opened = await payouts.openPayout({ order_id: order, rail: 'ACH', bank_link_id: link.id })
  return { user, order, link, opened }
}

test('a transfer that Moov may already hold stays Processing with a note to resend the row, and is not Failed', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedPayout(c)
      fake.failNextTransfer(null)

      const sent = await payouts.sendPayout(opened.id)

      assert.equal(sent.state, 'Processing', `the answer says the row is ${sent.state}`)
      assert.equal(sent.failure_reason, UNKNOWN_REASON)
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Processing', `the row is ${row?.state}`)
      assert.equal(row?.failure_reason, UNKNOWN_REASON)
      assert.equal(row?.provider_ref, null, 'no reference was learned: Moov never answered')
      assert.equal(sentTransfers().length, 1)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('after an unknown outcome a second openPayout for the order with no reason is refused with 409 and opens no row', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { order, link, opened } = await anOpenedPayout(c)
      fake.failNextTransfer(null)
      await payouts.sendPayout(opened.id)

      await assert.rejects(
        async () =>
          await payouts.openPayout({ order_id: order, rail: 'ACH', bank_link_id: link.id }),
        isConflict,
        'a second payout was opened beside a transfer that Moov may already hold'
      )
      assert.equal((await transfers.listForOrder(order, c)).length, 1)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a resend of the row after an unknown outcome sends the same idempotency key, and Moov holds one transfer', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedPayout(c)
      fake.failNextTransfer(null)
      await payouts.sendPayout(opened.id)
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Processing')

      const resent = await payouts.sendPayout(
        opened.id,
        { override_reason: 'the answer was lost, so this row is sent again' },
        await freshSession(c)
      )

      assert.equal(resent.state, 'Processing')
      assert.ok(resent.provider_ref, 'the resend did not learn the transfer the provider made')
      assert.equal(resent.failure_reason, null)
      const calls = sentTransfers()
      assert.equal(calls.length, 2, 'the row was sent twice')
      for (const call of calls) {
        assert.ok(
          call.detail.startsWith(`${transferKeyFor(opened.id)}:`),
          `a send carried another idempotency key: ${call.detail}`
        )
      }
      const held = fake.transfersHeld()
      assert.equal(held.length, 1, 'Moov holds more than one transfer for the row')
      assert.equal(held[0]!.transferID, resent.provider_ref)
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.provider_ref, held[0]!.transferID)
      assert.equal(row?.failure_reason, null, 'the note about the lost answer is still on the row')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a resend after an unknown outcome that Moov refuses moves the row to Failed', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedPayout(c)
      fake.failNextTransfer(null)
      await payouts.sendPayout(opened.id)
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Processing')
      fake.failNextTransfer(422)

      const resent = await payouts.sendPayout(
        opened.id,
        { override_reason: 'the answer was lost, so this row is sent again' },
        await freshSession(c)
      )

      assert.equal(resent.state, 'Failed')
      assert.ok(resent.failure_reason, 'a refusal carries a reason')
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Failed')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a resend after an unknown outcome that is unknown again keeps the row Processing with the note, on the same idempotency key', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedPayout(c)
      fake.failNextTransfer(null)
      await payouts.sendPayout(opened.id)
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Processing')
      fake.failNextTransfer(null)

      const resent = await payouts.sendPayout(
        opened.id,
        { override_reason: 'the answer was lost, so this row is sent again' },
        await freshSession(c)
      )

      assert.equal(resent.state, 'Processing')
      assert.equal(resent.failure_reason, UNKNOWN_REASON)
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Processing')
      assert.equal(row?.failure_reason, UNKNOWN_REASON)
      assert.equal(row?.provider_ref, null, 'no reference was learned: Moov never answered')
      const calls = sentTransfers()
      assert.equal(calls.length, 2, 'the row was sent twice')
      for (const call of calls) {
        assert.ok(
          call.detail.startsWith(`${transferKeyFor(opened.id)}:`),
          `a send carried another idempotency key: ${call.detail}`
        )
      }
      assert.equal(fake.transfersHeld().length, 1, 'Moov holds more than one transfer for the row')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a refusal from Moov marks the row Failed with a reason, and a new payout may be opened', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { order, link, opened } = await anOpenedPayout(c)
      fake.failNextTransfer(422)

      const sent = await payouts.sendPayout(opened.id)

      assert.equal(sent.state, 'Failed')
      assert.ok(sent.failure_reason, 'a refusal carries a reason')
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Failed')
      assert.equal(fake.transfersHeld().length, 0, 'a refused transfer is not held by Moov')

      const again = await payouts.openPayout({
        order_id: order,
        rail: 'ACH',
        bank_link_id: link.id,
      })
      assert.notEqual(again.id, opened.id)
      assert.equal(again.state, 'Not sent')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a credited Dorado account order needs a reason AND a fresh session to open a payout', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order } = await aPurchaseWithPayout(c, 'DORADO_ACCOUNT')
      await aLedgerEntry(c, customer, { type: 'Credit', order_id: order.id, amount: TOTAL })
      const body = { order_id: order.id, rail: 'ACH' } as const

      await assert.rejects(
        async () => await payouts.openPayout(body),
        isConflict,
        'a payout was opened with no reason on an order that was credited to the balance'
      )
      await assert.rejects(
        async () =>
          await payouts.openPayout(
            { ...body, override_reason: OVERRIDE_REASON },
            await staleSession(c)
          ),
        isForbidden,
        'a stale session with a reason still opened the payout'
      )
      assert.equal((await transfers.listForOrder(order.id, c)).length, 0)

      const opened = await payouts.openPayout(
        { ...body, override_reason: OVERRIDE_REASON },
        await freshSession(c)
      )
      assert.equal(opened.state, 'Not sent')
      assert.equal(opened.override_reason, OVERRIDE_REASON)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('an order paid out to the Dorado account needs a reason to open a payout, even before it is credited', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { order } = await aPurchaseWithPayout(c, 'DORADO_ACCOUNT')

      await assert.rejects(
        async () => await payouts.openPayout({ order_id: order.id, rail: 'ACH' }),
        isConflict
      )
      assert.equal((await transfers.listForOrder(order.id, c)).length, 0)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('an order that the ledger credited needs a reason to open a payout, whatever its method is', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order } = await aPurchaseWithPayout(c, 'ACH')
      await aLedgerEntry(c, customer, { type: 'Credit', order_id: order.id, amount: TOTAL })

      await assert.rejects(
        async () => await payouts.openPayout({ order_id: order.id, rail: 'ACH' }),
        isConflict
      )
      assert.equal((await transfers.listForOrder(order.id, c)).length, 0)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('a split between the Dorado account and a transfer opens the payout for the transfer share with no reason', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { order } = await aPurchaseWithPayout(c, 'ACH', 1200)
      const account = await methods.findByType('purchase', 'DORADO_ACCOUNT', c)
      const ach = await methods.findByType('purchase', 'ACH', c)
      await payoutMethods.create(order.id, { method_id: account!.id, amount: 400 }, c)
      await payoutMethods.create(order.id, { method_id: ach!.id, amount: 800 }, c)

      const opened = await payouts.openPayout({ order_id: order.id, rail: 'ACH' })

      assert.equal(opened.state, 'Not sent')
      assert.equal(Number(opened.amount), 800)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('opening a payout for a sale is refused as Invalid, and no row is written', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const sale = await aSale(c, user.id, 300)

      await assert.rejects(
        async () => await payouts.openPayout({ order_id: sale, rail: 'ACH' }),
        // assertDirection raises Invalid, which answers 422.
        (error: unknown) => error instanceof Invalid,
        'a payout was opened for a sale'
      )
      assert.equal((await transfers.listForOrder(sale, c)).length, 0)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('opening a payout for a cancelled purchase is refused with 409, and a reason with a fresh session does not change that', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aPurchase(c, user.id, 300)
      await cancelOrder(c, order)

      await assert.rejects(
        async () => await payouts.openPayout({ order_id: order, rail: 'ACH' }),
        isConflict,
        'a payout was opened for a cancelled order'
      )
      await assert.rejects(
        async () =>
          await payouts.openPayout(
            { order_id: order, rail: 'ACH', override_reason: OVERRIDE_REASON },
            await freshSession(c)
          ),
        isConflict,
        'a reason and a fresh session opened a payout for a cancelled order'
      )
      assert.equal((await transfers.listForOrder(order, c)).length, 0)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('adding funds after a payout transfer stands past Not sent and Failed needs a reason AND a fresh session', async () => {
  for (const state of ['Processing', 'Sent'] as const) {
    await inPinnedTransaction(
      async (c) => {
        const { customer, order } = await aPurchaseWithPayout(c, 'DORADO_ACCOUNT')
        await aStandingPayout(c, order.id, customer.id, state)

        await assert.rejects(
          async () => await ordersService.addFunds(order.id),
          isConflict,
          `${state}: funds were added with no reason beside a payout transfer`
        )
        assert.equal(await creditsOf(c, order.id), 0, `${state}: a refused request wrote a credit`)
        assert.equal(await fundsOf(c, customer.id), 0)

        await assert.rejects(
          async () =>
            await ordersService.addFunds(
              order.id,
              { override_reason: OVERRIDE_REASON },
              await staleSession(c)
            ),
          isForbidden,
          `${state}: a stale session with a reason still added funds`
        )
        assert.equal(await creditsOf(c, order.id), 0)

        await ordersService.addFunds(
          order.id,
          { override_reason: OVERRIDE_REASON },
          await freshSession(c)
        )
        assert.equal(await creditsOf(c, order.id), 1, `${state}: the override did not credit`)
        assert.equal(await fundsOf(c, customer.id), TOTAL)
      },
      { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
    )
  }
})

test('a payout transfer that is Not sent or Failed does not stand in the way of adding funds', async () => {
  for (const state of ['Not sent', 'Failed'] as const) {
    await inPinnedTransaction(
      async (c) => {
        const { customer, order } = await aPurchaseWithPayout(c, 'DORADO_ACCOUNT')
        await aStandingPayout(c, order.id, customer.id, state)

        await ordersService.addFunds(order.id)

        assert.equal(await creditsOf(c, order.id), 1, `${state}: the credit was refused`)
      },
      { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
    )
  }
})

test('on a split order the transfer of the bank share does not stand in the way of crediting the account share', async () => {
  for (const state of ['Processing', 'Sent'] as const) {
    await inPinnedTransaction(
      async (c) => {
        const { customer, order } = await aPurchaseWithPayout(c, 'ACH', 1200)
        const account = await methods.findByType('purchase', 'DORADO_ACCOUNT', c)
        const ach = await methods.findByType('purchase', 'ACH', c)
        await payoutMethods.create(order.id, { method_id: account!.id, amount: 400 }, c)
        await payoutMethods.create(order.id, { method_id: ach!.id, amount: 800 }, c)
        await aStandingPayout(c, order.id, customer.id, state, 800)

        await ordersService.addFunds(order.id)

        assert.equal(await creditsOf(c, order.id), 1, `${state}: the account share was refused`)
        assert.equal(await fundsOf(c, customer.id), 400)
      },
      { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
    )
  }
})

test('adding funds to a cancelled order is refused with 409, and a reason with a fresh session does not change that', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order } = await aPurchaseWithPayout(c, 'DORADO_ACCOUNT')
      await cancelOrder(c, order.id)

      await assert.rejects(
        async () => await ordersService.addFunds(order.id),
        isConflict,
        'funds were added to a cancelled order'
      )
      await assert.rejects(
        async () =>
          await ordersService.addFunds(
            order.id,
            { override_reason: OVERRIDE_REASON },
            await freshSession(c)
          ),
        isConflict,
        'a reason and a fresh session added funds to a cancelled order'
      )
      assert.equal(await creditsOf(c, order.id), 0)
      assert.equal(await fundsOf(c, customer.id), 0)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('changing the method of payout details is refused while a payout transfer stands, and the method is kept', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aPurchase(c, user.id, 300)
      const payout = await aPayout(c, user, { method: 'ACH', order: { id: order } })
      const link = await aVerifiedAccount(c, user.id)
      const opened = await payouts.openPayout({
        order_id: order,
        rail: 'ACH',
        bank_link_id: link.id,
      })
      await payouts.sendPayout(opened.id)
      const ach = await methods.findByType('purchase', 'ACH', c)

      await assert.rejects(
        async () => await patchDetails(payout.id, { method: 'WIRE' }),
        isConflict,
        'the method changed under a payout that is on its way'
      )
      assert.equal((await detailsRepo.getOne(payout.id, c))?.method_id, ach?.id)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('changing the method of payout details is refused on a credited order and on a cancelled order', async () => {
  await inPinnedTransaction(
    async (c) => {
      const credited = await aPurchaseWithPayout(c, 'ACH')
      await aLedgerEntry(c, credited.customer, {
        type: 'Credit',
        order_id: credited.order.id,
        amount: TOTAL,
      })
      await assert.rejects(
        async () => await patchDetails(credited.payout.id, { method: 'WIRE' }),
        isConflict,
        'the method changed on a credited order'
      )

      const cancelled = await aPurchaseWithPayout(c, 'ACH')
      await cancelOrder(c, cancelled.order.id)
      await assert.rejects(
        async () => await patchDetails(cancelled.payout.id, { method: 'WIRE' }),
        isConflict,
        'the method changed on a cancelled order'
      )

      const ach = await methods.findByType('purchase', 'ACH', c)
      assert.equal((await detailsRepo.getOne(credited.payout.id, c))?.method_id, ach?.id)
      assert.equal((await detailsRepo.getOne(cancelled.payout.id, c))?.method_id, ach?.id)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('changing the method of payout details is written while the payout transfer is only Not sent', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order, payout } = await aPurchaseWithPayout(c, 'ACH')
      await aStandingPayout(c, order.id, customer.id, 'Not sent')
      const wire = await methods.findByType('purchase', 'WIRE', c)

      const written = await patchDetails(payout.id, { method: 'WIRE' })

      assert.equal(written.method_id, wire?.id)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('a payout whose rail is not the rail of its bank link is refused with 409, nothing is sent and the row stays Not sent', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const link = await aVerifiedAccount(c, user.id)
      assert.equal(link.rail, 'ACH')
      const order = await aPurchase(c, user.id, 300)
      const opened = await payouts.openPayout({
        order_id: order,
        rail: 'RTP',
        bank_link_id: link.id,
      })
      assert.equal(opened.rail, 'RTP')

      await assert.rejects(
        async () => await payouts.sendPayout(opened.id),
        isConflict,
        'a payout was sent over a rail the bank link does not hold'
      )
      assert.equal(sentTransfers().length, 0)
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Not sent')

      const second = await aPurchase(c, user.id, 120)
      const same = await payouts.openPayout({
        order_id: second,
        rail: 'ACH',
        bank_link_id: link.id,
      })
      assert.equal((await payouts.sendPayout(same.id)).state, 'Processing')
      assert.equal(sentTransfers().length, 1)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('the Pay to list of a customer holds no link that staff recorded by hand, and such a link is not accepted for a payout', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const own = await aVerifiedAccount(c, user.id)
      const byHand = await banks.recordVaultedLink(user.id, 'acct_vendor_form', `pm_${aTag()}`)
      assert.equal(byHand.linked_by, 'vendor_form')

      const listed = await payouts.payTo(user.id)
      assert.deepEqual(
        listed.map((link) => link.id),
        [own.id],
        'the list offers a link that staff recorded by hand'
      )

      await assert.rejects(
        async () => await banks.payoutAccount(user.id, byHand.id),
        isConflict,
        'a link that staff recorded by hand was accepted for a customer payout'
      )
      assert.equal((await banks.payoutAccount(user.id, own.id)).id, own.id)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

// ---------------------------------------------------------------------------
// The send reads the order again. An answer that arrives for a row that left
// Processing is not lost. The provider here is the recorder (no live call).
// ---------------------------------------------------------------------------

const LATE_ANSWER =
  'provider answered after this row left Processing - the provider holds this transfer'

// A purchase paid out to a bank: payout details paid by ACH, a verified link, and
// a payout that is opened and not yet sent.
async function anOpenedBankPayout(c: PoolClient, total = TOTAL) {
  const { customer, order, payout } = await aPurchaseWithPayout(c, 'ACH', total)
  const link = await aVerifiedAccount(c, customer.id)
  const opened = await payouts.openPayout({
    order_id: order.id,
    rail: 'ACH',
    bank_link_id: link.id,
  })
  assert.equal(opened.state, 'Not sent')
  return { customer, order, payout, link, opened }
}

// The send needs a reason and a fresh session. Nothing is asked of Moov before
// both are given, and the row keeps the reason once it is sent.
async function assertSendNeedsAnOverride(c: PoolClient, transfer_id: string) {
  await assert.rejects(
    async () => await payouts.sendPayout(transfer_id),
    isConflict,
    'the payout was sent with no reason'
  )
  await assert.rejects(
    async () =>
      await payouts.sendPayout(
        transfer_id,
        { override_reason: OVERRIDE_REASON },
        await staleSession(c)
      ),
    isForbidden,
    'a stale session with a reason still sent the payout'
  )
  assert.equal(sentTransfers().length, 0, 'a transfer was asked for')
  assert.equal((await transfers.getOne(transfer_id, c))?.state, 'Not sent')

  const sent = await payouts.sendPayout(
    transfer_id,
    { override_reason: OVERRIDE_REASON },
    await freshSession(c)
  )
  assert.equal(sent.state, 'Processing')
  assert.equal((await transfers.getOne(transfer_id, c))?.override_reason, OVERRIDE_REASON)
  assert.equal(sentTransfers().length, 1)
}

test('a payout opened on a clean order is sent with no reason', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedBankPayout(c)

      const sent = await payouts.sendPayout(opened.id)

      assert.equal(sent.state, 'Processing')
      assert.equal(sentTransfers().length, 1)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('a payout opened on a clean order is refused at the send once the order is cancelled, and Moov holds no transfer', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { order, opened } = await anOpenedBankPayout(c)
      await cancelOrder(c, order.id)

      await assert.rejects(
        async () => await payouts.sendPayout(opened.id),
        isConflict,
        'a payout was sent for a cancelled order'
      )
      await assert.rejects(
        async () =>
          await payouts.sendPayout(
            opened.id,
            { override_reason: OVERRIDE_REASON },
            await freshSession(c)
          ),
        isConflict,
        'a reason and a fresh session sent a payout for a cancelled order'
      )
      assert.equal(sentTransfers().length, 0)
      assert.equal(fake.transfersHeld().length, 0, 'Moov holds a transfer for a cancelled order')
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Not sent')
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('a payout on a sale is refused at the send, and Moov holds no transfer', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const link = await aVerifiedAccount(c, user.id)
      const sale = await aSale(c, user.id, 300)
      const written = await transfers.create(
        {
          order_id: sale,
          refining_order_id: null,
          kind: 'payout',
          rail: 'ACH',
          state: 'Not sent',
          amount: 300,
          counterparty_user_id: user.id,
          details_id: null,
          bank_link_id: link.id,
          provider: null,
          provider_ref: null,
          reference: 'SO-1',
          idempotency_key: null,
          override_reason: null,
        },
        c
      )
      assert.ok(written, 'the payout row was not written')

      await assert.rejects(
        async () => await payouts.sendPayout(written.id),
        (error: unknown) => error instanceof Invalid,
        'a payout on a sale was sent'
      )
      assert.equal(sentTransfers().length, 0)
      assert.equal((await transfers.getOne(written.id, c))?.state, 'Not sent')
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('a payout opened on an ACH order whose method is then set to the Dorado account needs a reason AND a fresh session to send', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { payout, opened } = await anOpenedBankPayout(c)
      await patchDetails(payout.id, { method: 'DORADO_ACCOUNT' })

      await assertSendNeedsAnOverride(c, opened.id)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('a payout opened on an ACH order, then set to the Dorado account and credited, needs a reason AND a fresh session to send', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { order, payout, opened } = await anOpenedBankPayout(c)
      await patchDetails(payout.id, { method: 'DORADO_ACCOUNT' })
      await ordersService.addFunds(order.id)
      assert.equal(await creditsOf(c, order.id), 1)

      await assertSendNeedsAnOverride(c, opened.id)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('a payout opened on an ACH order that the ledger then credited by another way needs a reason AND a fresh session to send', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order, opened } = await anOpenedBankPayout(c)
      await aLedgerEntry(c, customer, { type: 'Credit', order_id: order.id, amount: TOTAL })

      await assertSendNeedsAnOverride(c, opened.id)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('one reason and one fresh session send a standing row of an order the ledger credited', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order, opened } = await anOpenedBankPayout(c)
      fake.failNextTransfer(null)
      await payouts.sendPayout(opened.id)
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Processing')
      await aLedgerEntry(c, customer, { type: 'Credit', order_id: order.id, amount: TOTAL })

      await assert.rejects(
        async () => await payouts.sendPayout(opened.id),
        isConflict,
        'a standing row of a credited order was sent with no reason'
      )
      assert.equal(sentTransfers().length, 1)

      const resent = await payouts.sendPayout(
        opened.id,
        { override_reason: OVERRIDE_REASON },
        await freshSession(c)
      )

      assert.equal(resent.state, 'Processing')
      assert.ok(resent.provider_ref, 'the resend did not learn the transfer the provider made')
      assert.equal(sentTransfers().length, 2)
      assert.equal(fake.transfersHeld().length, 1)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

test('on a split order whose account share is credited the bank share opens and is sent with no reason', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, order } = await aPurchaseWithPayout(c, 'ACH', 1200)
      const account = await methods.findByType('purchase', 'DORADO_ACCOUNT', c)
      const ach = await methods.findByType('purchase', 'ACH', c)
      await payoutMethods.create(order.id, { method_id: account!.id, amount: 400 }, c)
      await payoutMethods.create(order.id, { method_id: ach!.id, amount: 800 }, c)
      await ordersService.addFunds(order.id)
      assert.equal(await creditsOf(c, order.id), 1, 'the account share was not credited')
      const link = await aVerifiedAccount(c, customer.id)

      const opened = await payouts.openPayout({
        order_id: order.id,
        rail: 'ACH',
        bank_link_id: link.id,
      })
      assert.equal(opened.state, 'Not sent')
      assert.equal(Number(opened.amount), 800)
      assert.equal(opened.override_reason, null)

      const sent = await payouts.sendPayout(opened.id)

      assert.equal(sent.state, 'Processing')
      assert.equal(sentTransfers().length, 1)
    },
    { actor: TEST_ACTOR.id, lock: FUNDS_LOCKS }
  )
})

// The send is held by Moov, the row is failed by hand while it waits, and then
// Moov answers. The fake answers inline, so the test closes the row from inside
// the call that the service makes to the fake.
function failTheRowWhileTheSendIsHeld(
  transfer_id: string,
  answer: 'sent' | 'refused' | 'unknown'
): void {
  vi.spyOn(fake.rails, 'createTransfer').mockImplementationOnce(async (request) => {
    await rails.markFailed(transfer_id, 'closed by hand')
    if (answer === 'refused') fake.failNextTransfer(422)
    if (answer === 'unknown') fake.failNextTransfer(null)
    return await fake.createTransfer(request)
  })
}

test('an answer of a send that arrives for a row failed by hand writes the reference, keeps Failed, says Moov holds the transfer and keeps the reason the row had', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedPayout(c)
      failTheRowWhileTheSendIsHeld(opened.id, 'sent')

      const answered = await payouts.sendPayout(opened.id)

      const held = fake.transfersHeld()
      assert.equal(held.length, 1)
      assert.equal(answered.state, 'Failed')
      assert.equal(answered.provider_ref, held[0]!.transferID)
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Failed')
      assert.equal(row?.provider_ref, held[0]!.transferID)
      assert.equal(row?.failure_reason, `${LATE_ANSWER} (before: closed by hand)`)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a refusal of a send that arrives for a row failed by hand changes nothing and the call returns', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedPayout(c)
      failTheRowWhileTheSendIsHeld(opened.id, 'refused')

      const answered = await payouts.sendPayout(opened.id)

      assert.equal(answered.state, 'Failed')
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Failed')
      assert.equal(row?.provider_ref, null)
      assert.equal(row?.failure_reason, 'closed by hand')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('an unknown outcome of a send that arrives for a row failed by hand changes nothing and the call returns', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedPayout(c)
      failTheRowWhileTheSendIsHeld(opened.id, 'unknown')

      const answered = await payouts.sendPayout(opened.id)

      assert.equal(answered.state, 'Failed')
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Failed')
      assert.equal(row?.provider_ref, null)
      assert.equal(row?.failure_reason, 'closed by hand')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

// The row is closed some other way while the send is held.
function whileTheSendIsHeld(close: () => Promise<unknown>): void {
  vi.spyOn(fake.rails, 'createTransfer').mockImplementationOnce(async (request) => {
    await close()
    return await fake.createTransfer(request)
  })
}

test('an answer of a send that arrives for a row marked Sent by hand keeps the reference staff typed, keeps Sent and names the transfer of Moov', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedPayout(c)
      whileTheSendIsHeld(() => payouts.markSent(opened.id, 'WIRE-TYPED-REF-1'))

      const answered = await payouts.sendPayout(opened.id)

      const held = fake.transfersHeld()
      assert.equal(held.length, 1)
      const note = `${LATE_ANSWER} as ${held[0]!.transferID}`
      assert.equal(answered.state, 'Sent')
      assert.equal(answered.provider_ref, 'WIRE-TYPED-REF-1')
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Sent')
      assert.equal(row?.provider_ref, 'WIRE-TYPED-REF-1')
      assert.equal(row?.failure_reason, note)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a second answer for the same transfer of Moov changes nothing on a row that left Processing', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedPayout(c)
      failTheRowWhileTheSendIsHeld(opened.id, 'sent')
      await payouts.sendPayout(opened.id)
      const held = fake.transfersHeld()
      assert.equal(held.length, 1)
      const before = await transfers.getOne(opened.id, c)
      assert.equal(before?.provider_ref, held[0]!.transferID)
      assert.equal(before?.failure_reason, `${LATE_ANSWER} (before: closed by hand)`)

      await rails.settle(opened.id, { outcome: 'sent', value: held[0]! }, 'the provider refused')

      const after = await transfers.getOne(opened.id, c)
      assert.equal(after?.provider_ref, before?.provider_ref)
      assert.equal(after?.state, before?.state)
      assert.equal(after?.failure_reason, before?.failure_reason)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a refusal of a send that arrives for a row marked Sent by hand leaves the row Sent with the reference staff typed and no failure reason', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedPayout(c)
      whileTheSendIsHeld(async () => {
        await payouts.markSent(opened.id, 'WIRE-TYPED-REF-1')
        fake.failNextTransfer(422)
      })

      const answered = await payouts.sendPayout(opened.id)

      assert.equal(answered.state, 'Sent')
      assert.equal(fake.transfersHeld().length, 0, 'a refused transfer is not held by Moov')
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Sent')
      assert.equal(row?.provider_ref, 'WIRE-TYPED-REF-1')
      assert.equal(row?.failure_reason, null)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a second answer for the same transfer of Moov changes nothing on a row marked Sent by hand', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedPayout(c)
      whileTheSendIsHeld(() => payouts.markSent(opened.id, 'WIRE-TYPED-REF-1'))
      await payouts.sendPayout(opened.id)
      const held = fake.transfersHeld()
      assert.equal(held.length, 1)
      const before = await transfers.getOne(opened.id, c)
      assert.equal(before?.provider_ref, 'WIRE-TYPED-REF-1')
      assert.equal(before?.failure_reason, `${LATE_ANSWER} as ${held[0]!.transferID}`)

      await rails.settle(opened.id, { outcome: 'sent', value: held[0]! }, 'the provider refused')

      const after = await transfers.getOne(opened.id, c)
      assert.equal(after?.provider_ref, before?.provider_ref)
      assert.equal(after?.state, before?.state)
      assert.equal(after?.failure_reason, before?.failure_reason)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('an answer of a send that arrives for a row marked Sent by hand and then failed by hand names the transfer of Moov and the reason the row had, and the typed reference stays', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { opened } = await anOpenedPayout(c)
      whileTheSendIsHeld(async () => {
        await payouts.markSent(opened.id, 'WIRE-TYPED-REF-1')
        await rails.markFailed(opened.id, 'typed in by mistake')
      })

      const answered = await payouts.sendPayout(opened.id)

      const held = fake.transfersHeld()
      assert.equal(held.length, 1)
      const note = `${LATE_ANSWER} as ${held[0]!.transferID} (before: typed in by mistake)`
      assert.equal(answered.state, 'Failed')
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Failed')
      assert.equal(row?.provider_ref, 'WIRE-TYPED-REF-1')
      assert.equal(row?.failure_reason, note)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})
