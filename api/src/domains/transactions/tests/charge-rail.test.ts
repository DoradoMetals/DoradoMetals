import { test, beforeEach, afterEach, afterAll, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { Conflict, Forbidden } from '#shared/errors.ts'
import { aUser } from '#shared/testing/builders/index.ts'
import { aSessionRow } from '#accounts/auth/tests/harness.ts'
import { STEP_UP_FRESH_SECONDS } from '#accounts/auth/rules.ts'
import * as fake from '#providers/moov/fake.ts'
import * as bankLinks from '#db/payments/bank-links/repo.ts'
import * as transfers from '#db/payments/transfers/repo.ts'
import * as charges from '#transactions/charges/service.ts'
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

async function aSale(c: PoolClient, user_id: string, owed: number): Promise<string> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO orders.orders (direction, number, user_id)
     VALUES ('sale', nextval('orders.sale_number_seq'), $1) RETURNING id`,
    [user_id],
    c
  )
  const id = rows[0]!.id
  await query(
    `INSERT INTO orders.transactions (order_id, total, post_charges_amount) VALUES ($1, $2, $2)`,
    [id, owed],
    c
  )
  return id
}

async function aVerifiedAccount(c: PoolClient, user_id: string) {
  // A charge draws from the debit method of the bank account of the link.
  fake.offerPaymentMethods('acct_customer', [
    {
      paymentMethodID: 'pm_customer_debit',
      paymentMethodType: 'ach-debit-collect',
      bankAccountID: 'bank_1',
      bankName: 'Test Bank',
      lastFourAccountNumber: '4321',
    },
  ])
  return await bankLinks.create(
    {
      user_id,
      provider: 'moov',
      moov_account_id: 'acct_customer',
      moov_bank_account_id: 'bank_1',
      payment_method_id: 'pm_customer',
      rail: 'RTP',
      holder_name: 'Test Holder',
      bank_name: 'Test Bank',
      last_four: '4321',
      status: 'verified',
      linked_by: 'plaid',
    },
    c
  )
}

test('a charge runs Due -> Processing -> Received on the customer transfer', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aSale(c, user.id, 812.34)
      const link = await aVerifiedAccount(c, user.id)

      const opened = await charges.openCharge({ order_id: order, rail: 'RTP' })
      assert.equal(opened.state, 'Due')

      const requested = await charges.requestCharge(opened.id, link.id)
      assert.equal(requested.state, 'Processing')
      assert.ok(requested.provider_ref)

      const event = fake.eventFor(requested.provider_ref as string, 'completed')
      assert.equal(await rails.applyMoovEvent(event), true)
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Received')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('the customer bank is the SOURCE of a charge and the wallet the destination', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aSale(c, user.id, 100)
      const link = await aVerifiedAccount(c, user.id)
      const opened = await charges.openCharge({ order_id: order, rail: 'ACH' })
      await charges.requestCharge(opened.id, link.id)

      assert.equal(
        fake.recorded().filter((call) => call.what === 'createTransfer').length,
        1,
        'exactly one provider transfer per charge'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a card charge keeps the Stripe path and lands Received on payment_intent.succeeded', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aSale(c, user.id, 500)
      const opened = await charges.openCharge({ order_id: order, rail: 'CARD' })
      assert.equal(opened.state, 'Due')

      assert.equal(await rails.settleCardCharge(order, 'pi_card_1', c), true)
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Received')

      assert.equal(
        await rails.settleCardCharge(order, 'pi_card_1', c),
        false,
        'a retried Stripe delivery settles once'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a charge on an order that owes nothing is refused', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aSale(c, user.id, 0)
      await assert.rejects(
        async () => await charges.openCharge({ order_id: order, rail: 'ACH' }),
        /owes nothing/
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('opening the same charge twice is one row', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aSale(c, user.id, 250)
      const first = await charges.openCharge({ order_id: order, rail: 'ACH' })
      const second = await charges.openCharge({ order_id: order, rail: 'ACH' })
      assert.equal(second.id, first.id)
      assert.equal((await transfers.listForOrder(order, c)).length, 1)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

// ---------------------------------------------------------------------------
// A request for a charge that ends with an unknown outcome leaves one standing
// charge, as a payout does. The provider here is the recorder (no live call).
// ---------------------------------------------------------------------------

const UNKNOWN_REASON = 'provider outcome unknown - resend this row, do not open a new one'

// An ACH link, and the debit method Moov offers for its bank account.
async function aLinkWithADebitMethod(c: PoolClient, user_id: string) {
  fake.offerPaymentMethods('acct_customer', [
    {
      paymentMethodID: 'pm_customer_debit',
      paymentMethodType: 'ach-debit-collect',
      bankAccountID: 'bank_1',
      bankName: 'Test Bank',
      lastFourAccountNumber: '4321',
    },
  ])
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

test('a charge that Moov may already hold stays Processing with a note to resend the row, and is not Failed', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aSale(c, user.id, 400)
      const link = await aLinkWithADebitMethod(c, user.id)
      const opened = await charges.openCharge({ order_id: order, rail: 'ACH' })
      fake.failNextTransfer(null)

      const requested = await charges.requestCharge(opened.id, link.id)

      assert.equal(requested.state, 'Processing', `the answer says the row is ${requested.state}`)
      assert.equal(requested.failure_reason, UNKNOWN_REASON)
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Processing', `the row is ${row?.state}`)
      assert.equal(row?.failure_reason, UNKNOWN_REASON)
      assert.equal(row?.provider_ref, null, 'no reference was learned: Moov never answered')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('after an unknown outcome the order has the one Processing charge, and opening a charge again returns it', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aSale(c, user.id, 400)
      const link = await aLinkWithADebitMethod(c, user.id)
      const opened = await charges.openCharge({ order_id: order, rail: 'ACH' })
      fake.failNextTransfer(null)
      await charges.requestCharge(opened.id, link.id)

      const again = await charges.openCharge({ order_id: order, rail: 'ACH' })

      assert.equal(again.id, opened.id, 'a second charge was opened beside one Moov may hold')
      assert.equal(again.state, 'Processing')
      assert.equal((await transfers.listForOrder(order, c)).length, 1)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a refusal from Moov marks the charge Failed with a reason', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aSale(c, user.id, 400)
      const link = await aLinkWithADebitMethod(c, user.id)
      const opened = await charges.openCharge({ order_id: order, rail: 'ACH' })
      fake.failNextTransfer(422)

      const requested = await charges.requestCharge(opened.id, link.id)

      assert.equal(requested.state, 'Failed')
      assert.ok(requested.failure_reason, 'a refusal carries a reason')
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Failed')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

// ---------------------------------------------------------------------------
// The one door out of an unknown outcome: run the request for the same charge
// again, with a reason and a fresh step-up. It sends the same idempotency key.
// `requestCharge(transfer_id, bank_link_id, body = {}, session_id = null,
// is_owner = false)`: the first argument is the id of the charge, the second the
// id of the bank link it is drawn from.
// ---------------------------------------------------------------------------

const OVERRIDE_REASON = 'staff checked this with the customer by phone'
const isConflict = (error: unknown) => error instanceof Conflict
const isForbidden = (error: unknown) => error instanceof Forbidden

const sentTransfers = () => fake.recorded().filter((call) => call.what === 'createTransfer')

// A session that was made now is fresh. A session made six minutes ago, with no
// step-up since, is not.
const freshSession = (c: PoolClient) => aSessionRow(c, TEST_ACTOR.id, 0)
const staleSession = (c: PoolClient) => aSessionRow(c, TEST_ACTOR.id, STEP_UP_FRESH_SECONDS + 60)

// A charge that Moov may already hold: the transfer was made and the answer was lost.
async function anUnknownCharge(c: PoolClient) {
  const user = await aUser(c)
  const order = await aSale(c, user.id, 400)
  const link = await aLinkWithADebitMethod(c, user.id)
  const opened = await charges.openCharge({ order_id: order, rail: 'ACH' })
  fake.failNextTransfer(null)
  await charges.requestCharge(opened.id, link.id)
  return { link, opened }
}

test('after an unknown outcome a second request for the charge with no reason is refused with 409 and sends nothing', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await anUnknownCharge(c)

      await assert.rejects(
        async () => await charges.requestCharge(opened.id, link.id),
        isConflict,
        'the charge was sent again with no reason'
      )
      assert.equal(sentTransfers().length, 1, 'a second transfer was asked for')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('after an unknown outcome a request with a reason and a stale session is refused, and the charge is unchanged', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await anUnknownCharge(c)

      await assert.rejects(
        async () =>
          await charges.requestCharge(
            opened.id,
            link.id,
            { override_reason: OVERRIDE_REASON },
            await staleSession(c)
          ),
        isForbidden,
        'a stale session with a reason still sent the charge'
      )
      assert.equal(sentTransfers().length, 1, 'a second transfer was asked for')
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Processing')
      assert.equal(row?.failure_reason, UNKNOWN_REASON)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('after an unknown outcome a request with a reason and a fresh session sends the same idempotency key, and Moov holds one transfer', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await anUnknownCharge(c)

      const resent = await charges.requestCharge(
        opened.id,
        link.id,
        { override_reason: OVERRIDE_REASON },
        await freshSession(c)
      )

      assert.equal(resent.state, 'Processing')
      assert.ok(resent.provider_ref, 'the resend did not learn the transfer the provider made')
      assert.equal(resent.failure_reason, null)
      const calls = sentTransfers()
      assert.equal(calls.length, 2, 'the charge was sent twice')
      for (const call of calls) {
        assert.ok(
          call.detail.startsWith(`${transferKeyFor(opened.id)}:`),
          `a send carried another idempotency key: ${call.detail}`
        )
      }
      const held = fake.transfersHeld()
      assert.equal(held.length, 1, 'Moov holds more than one transfer for the charge')
      assert.equal(held[0]!.transferID, resent.provider_ref)
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.provider_ref, held[0]!.transferID)
      assert.equal(row?.failure_reason, null)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a request after an unknown outcome that Moov refuses moves the charge to Failed', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await anUnknownCharge(c)
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Processing')
      fake.failNextTransfer(422)

      const resent = await charges.requestCharge(
        opened.id,
        link.id,
        { override_reason: OVERRIDE_REASON },
        await freshSession(c)
      )

      assert.equal(resent.state, 'Failed')
      assert.ok(resent.failure_reason, 'a refusal carries a reason')
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Failed')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a request after an unknown outcome that is unknown again keeps the charge Processing with the note, on the same idempotency key', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await anUnknownCharge(c)
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Processing')
      fake.failNextTransfer(null)

      const resent = await charges.requestCharge(
        opened.id,
        link.id,
        { override_reason: OVERRIDE_REASON },
        await freshSession(c)
      )

      assert.equal(resent.state, 'Processing')
      assert.equal(resent.failure_reason, UNKNOWN_REASON)
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Processing')
      assert.equal(row?.failure_reason, UNKNOWN_REASON)
      assert.equal(row?.provider_ref, null, 'no reference was learned: Moov never answered')
      const calls = sentTransfers()
      assert.equal(calls.length, 2, 'the charge was sent twice')
      for (const call of calls) {
        assert.ok(
          call.detail.startsWith(`${transferKeyFor(opened.id)}:`),
          `a send carried another idempotency key: ${call.detail}`
        )
      }
      assert.equal(
        fake.transfersHeld().length,
        1,
        'Moov holds more than one transfer for the charge'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a Processing charge that holds a provider reference is refused with 409 even with a reason and a fresh session', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aSale(c, user.id, 400)
      const link = await aLinkWithADebitMethod(c, user.id)
      const opened = await charges.openCharge({ order_id: order, rail: 'ACH' })
      const requested = await charges.requestCharge(opened.id, link.id)
      assert.equal(requested.state, 'Processing')
      assert.ok(requested.provider_ref)

      await assert.rejects(
        async () =>
          await charges.requestCharge(
            opened.id,
            link.id,
            { override_reason: OVERRIDE_REASON },
            await freshSession(c)
          ),
        isConflict,
        'a charge that Moov answered was sent again'
      )
      assert.equal(sentTransfers().length, 1, 'a second transfer was asked for')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a Failed charge is refused with 409 even with a reason and a fresh session', async () => {
  await inPinnedTransaction(
    async (c) => {
      const user = await aUser(c)
      const order = await aSale(c, user.id, 400)
      const link = await aLinkWithADebitMethod(c, user.id)
      const opened = await charges.openCharge({ order_id: order, rail: 'ACH' })
      await charges.failCharge(opened.id, 'R01 insufficient funds')

      await assert.rejects(
        async () =>
          await charges.requestCharge(
            opened.id,
            link.id,
            { override_reason: OVERRIDE_REASON },
            await freshSession(c)
          ),
        isConflict,
        'a Failed charge was sent again'
      )
      assert.equal(sentTransfers().length, 0, 'a transfer was asked for')
      assert.equal((await transfers.getOne(opened.id, c))?.state, 'Failed')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

// ---------------------------------------------------------------------------
// A resend names the link of the row. An answer that arrives for a row that
// left Processing is not lost.
// ---------------------------------------------------------------------------

const LATE_ANSWER =
  'provider answered after this row left Processing - the provider holds this transfer'

const debitMethodOf = (bankAccountID: string, paymentMethodID: string) => ({
  paymentMethodID,
  paymentMethodType: 'ach-debit-collect',
  bankAccountID,
  bankName: 'Test Bank',
  lastFourAccountNumber: '4321',
})

test('a resend that names another bank link than the one of the row is refused with 409, nothing more is sent and the row keeps its link', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await anUnknownCharge(c)
      const other = await bankLinks.create(
        {
          user_id: opened.counterparty_user_id as string,
          provider: 'moov',
          moov_account_id: 'acct_customer',
          moov_bank_account_id: 'bank_2',
          payment_method_id: 'pm_customer_2',
          rail: 'ACH',
          holder_name: 'Test Holder',
          bank_name: 'Test Bank',
          last_four: '4417',
          status: 'verified',
          linked_by: 'plaid',
        },
        c
      )
      fake.offerPaymentMethods('acct_customer', [
        debitMethodOf('bank_1', 'pm_customer_debit'),
        debitMethodOf('bank_2', 'pm_customer_2_debit'),
      ])
      const asked = fake.recorded().length

      await assert.rejects(
        async () =>
          await charges.requestCharge(
            opened.id,
            other.id,
            { override_reason: OVERRIDE_REASON },
            await freshSession(c)
          ),
        isConflict,
        'a resend was sent over a link that is not the one of the row'
      )

      assert.equal(sentTransfers().length, 1, 'a second transfer was asked for')
      assert.equal(fake.recorded().length, asked, 'Moov was asked something more')
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.bank_link_id, link.id, 'the row lost its own link')
      assert.equal(row?.state, 'Processing')
      assert.equal(row?.failure_reason, UNKNOWN_REASON)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('a resend that names the link of the row is sent, and the row holds the link it had', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await anUnknownCharge(c)

      const resent = await charges.requestCharge(
        opened.id,
        link.id,
        { override_reason: OVERRIDE_REASON },
        await freshSession(c)
      )

      assert.equal(resent.state, 'Processing')
      assert.equal(resent.bank_link_id, link.id)
      assert.equal(sentTransfers().length, 2)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('a resend writes its override reason on the row, and the row gives it back', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await anUnknownCharge(c)
      assert.equal((await transfers.getOne(opened.id, c))?.override_reason, null)

      await charges.requestCharge(
        opened.id,
        link.id,
        { override_reason: OVERRIDE_REASON },
        await freshSession(c)
      )

      assert.equal((await transfers.getOne(opened.id, c))?.override_reason, OVERRIDE_REASON)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] }
  )
})

// The request is held by Moov, the row is failed by hand while it waits, and
// then Moov answers. The fake answers inline, so the test closes the row from
// inside the call that the service makes to the fake.
function failTheRowWhileTheRequestIsHeld(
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

async function aDueChargeWithALink(c: PoolClient) {
  const user = await aUser(c)
  const order = await aSale(c, user.id, 400)
  const link = await aLinkWithADebitMethod(c, user.id)
  const opened = await charges.openCharge({ order_id: order, rail: 'ACH' })
  return { link, opened }
}

test('an answer of a request that arrives for a charge failed by hand writes the reference, keeps Failed, says Moov holds the transfer and keeps the reason the charge had', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await aDueChargeWithALink(c)
      failTheRowWhileTheRequestIsHeld(opened.id, 'sent')

      const answered = await charges.requestCharge(opened.id, link.id)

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

test('a refusal of a request that arrives for a charge failed by hand changes nothing and the call returns', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await aDueChargeWithALink(c)
      failTheRowWhileTheRequestIsHeld(opened.id, 'refused')

      const answered = await charges.requestCharge(opened.id, link.id)

      assert.equal(answered.state, 'Failed')
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.provider_ref, null)
      assert.equal(row?.failure_reason, 'closed by hand')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('an unknown outcome of a request that arrives for a charge failed by hand changes nothing and the call returns', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await aDueChargeWithALink(c)
      failTheRowWhileTheRequestIsHeld(opened.id, 'unknown')

      const answered = await charges.requestCharge(opened.id, link.id)

      assert.equal(answered.state, 'Failed')
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.provider_ref, null)
      assert.equal(row?.failure_reason, 'closed by hand')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('an answer of a request that arrives for a charge marked Received by hand keeps the reference staff typed, keeps Received and names the transfer of Moov', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await aDueChargeWithALink(c)
      vi.spyOn(fake.rails, 'createTransfer').mockImplementationOnce(async (request) => {
        await charges.markReceived(opened.id, 'WIRE-TYPED-REF-1')
        return await fake.createTransfer(request)
      })

      const answered = await charges.requestCharge(opened.id, link.id)

      const held = fake.transfersHeld()
      assert.equal(held.length, 1)
      const note = `${LATE_ANSWER} as ${held[0]!.transferID}`
      assert.equal(answered.state, 'Received')
      assert.equal(answered.provider_ref, 'WIRE-TYPED-REF-1')
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Received')
      assert.equal(row?.provider_ref, 'WIRE-TYPED-REF-1')
      assert.equal(row?.failure_reason, note)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})

test('a refusal of a request that arrives for a charge marked Received by hand leaves the charge Received with the reference staff typed and no failure reason', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { link, opened } = await aDueChargeWithALink(c)
      vi.spyOn(fake.rails, 'createTransfer').mockImplementationOnce(async (request) => {
        await charges.markReceived(opened.id, 'WIRE-TYPED-REF-1')
        fake.failNextTransfer(422)
        return await fake.createTransfer(request)
      })

      const answered = await charges.requestCharge(opened.id, link.id)

      assert.equal(answered.state, 'Received')
      assert.equal(fake.transfersHeld().length, 0, 'a refused transfer is not held by Moov')
      const row = await transfers.getOne(opened.id, c)
      assert.equal(row?.state, 'Received')
      assert.equal(row?.provider_ref, 'WIRE-TYPED-REF-1')
      assert.equal(row?.failure_reason, null)
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS }
  )
})
