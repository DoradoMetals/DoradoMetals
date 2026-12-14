import { test, beforeEach, afterEach, afterAll, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { Conflict } from '#shared/errors.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser } from '#shared/testing/builders/index.ts'
import * as fake from '#providers/moov/fake.ts'
import type { MoovPaymentMethod } from '#providers/moov/types.ts'
import * as bankLinks from '#db/payments/bank-links/repo.ts'
import * as transfers from '#db/payments/transfers/repo.ts'
import * as charges from '#transactions/charges/service.ts'

// A charge draws from the one ach-debit-collect method of the bank account of
// the link. The credit method the link holds is for payouts and is never the
// source. No such method, or more than one, refuses the charge with 409, and
// the provider is not asked to move money. The provider here is the recorder
// (no live call).

process.env.MOOV_ACCOUNT_ID = 'acct_platform'
process.env.MOOV_WALLET_PAYMENT_METHOD_ID = 'pm_wallet'

const created = () => vi.spyOn(fake.rails, 'createTransfer')
let asked: ReturnType<typeof created>

beforeEach(() => {
  fake.reset()
  asked = created()
})
afterEach(() => {
  vi.restoreAllMocks()
})
afterAll(async () => {
  await pool.end()
})

const ACCOUNT = 'acct_customer'
const OWN_BANK = 'bank_own'
const OTHER_BANK = 'bank_other'
const HELD = 'pm_credit_held'
const CREDIT = 'ach-credit-standard'
const COLLECT = 'ach-debit-collect'
const FUND = 'ach-debit-fund'

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] })

const aMethod = (
  paymentMethodID: string,
  paymentMethodType: string,
  bankAccountID: string = OWN_BANK
): MoovPaymentMethod => ({
  paymentMethodID,
  paymentMethodType,
  bankAccountID,
  bankName: 'Test Bank',
  lastFourAccountNumber: '4321',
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

// A Due charge on a sale, a verified link that holds a credit method, and the
// methods the Moov account offers.
async function aDueCharge(c: PoolClient, offered: MoovPaymentMethod[]) {
  const user = await aUser(c)
  const order = await aSale(c, user.id, 250)
  const link = await bankLinks.create(
    {
      user_id: user.id,
      provider: 'moov',
      moov_account_id: ACCOUNT,
      moov_bank_account_id: OWN_BANK,
      payment_method_id: HELD,
      rail: 'ACH',
      holder_name: 'Test Holder',
      bank_name: 'Test Bank',
      last_four: '4321',
      status: 'verified',
      linked_by: 'plaid',
    },
    c
  )
  fake.offerPaymentMethods(ACCOUNT, offered)
  const charge = await charges.openCharge({ order_id: order, rail: 'ACH' })
  assert.equal(charge.state, 'Due')
  return { link, charge }
}

const sentTransfers = () => fake.recorded().filter((call) => call.what === 'createTransfer')

async function assertRefusedAndStillDue(
  c: PoolClient,
  charge_id: string,
  link_id: string,
  what: string
) {
  await assert.rejects(
    async () => await charges.requestCharge(charge_id, link_id),
    (error: unknown) => error instanceof Conflict,
    `${what}: the charge was not refused with 409`
  )
  assert.equal(sentTransfers().length, 0, `${what}: the provider was asked to move money`)
  const after = await transfers.getOne(charge_id, c)
  assert.equal(after?.state, 'Due', `${what}: a refused request moved the charge`)
  assert.equal(after?.bank_link_id, null, `${what}: a refused request named a bank link`)
}

test('a charge is drawn from the debit method of the link bank account, not from the credit method the link holds', async () => {
  await inWorld(async (c) => {
    const { link, charge } = await aDueCharge(c, [
      aMethod(HELD, CREDIT),
      aMethod('pm_collect_other_bank', COLLECT, OTHER_BANK),
      aMethod('pm_collect_own', COLLECT),
    ])

    const requested = await charges.requestCharge(charge.id, link.id)

    assert.equal(requested.state, 'Processing')
    assert.equal(asked.mock.calls.length, 1, 'exactly one provider transfer per charge')
    const sent = asked.mock.calls[0]![0]
    assert.notEqual(
      sent.sourcePaymentMethodID,
      HELD,
      'the charge was drawn from the credit method the link holds for payouts'
    )
    assert.equal(sent.sourcePaymentMethodID, 'pm_collect_own')
    assert.equal(sent.destinationPaymentMethodID, 'pm_wallet')
  })
})

test('a Moov account that offers a debit method of another bank account only refuses the charge with 409', async () => {
  await inWorld(async (c) => {
    const { link, charge } = await aDueCharge(c, [
      aMethod(HELD, CREDIT),
      aMethod('pm_collect_other_bank', COLLECT, OTHER_BANK),
    ])
    await assertRefusedAndStillDue(c, charge.id, link.id, 'a debit method of another bank')
  })
})

test('two debit methods on the link bank account refuse the charge with 409', async () => {
  await inWorld(async (c) => {
    const { link, charge } = await aDueCharge(c, [
      aMethod(HELD, CREDIT),
      aMethod('pm_collect_first', COLLECT),
      aMethod('pm_collect_second', COLLECT),
    ])
    await assertRefusedAndStillDue(c, charge.id, link.id, 'two debit methods')
  })
})

test('an ach-debit-fund method on the link bank account is not a source, and refuses the charge with 409', async () => {
  await inWorld(async (c) => {
    const { link, charge } = await aDueCharge(c, [
      aMethod(HELD, CREDIT),
      aMethod('pm_fund_own', FUND),
    ])
    await assertRefusedAndStillDue(c, charge.id, link.id, 'an ach-debit-fund method')
  })
})

test('a charge that was sent leaves the payment method of the link as it was', async () => {
  await inWorld(async (c) => {
    const { link, charge } = await aDueCharge(c, [
      aMethod(HELD, CREDIT),
      aMethod('pm_collect_own', COLLECT),
    ])
    assert.equal(link.payment_method_id, HELD)

    const requested = await charges.requestCharge(charge.id, link.id)
    assert.equal(requested.state, 'Processing')

    const after = await bankLinks.getOne(link.id, c)
    assert.equal(
      after?.payment_method_id,
      HELD,
      'the debit method was stored on the link, where only the payout method belongs'
    )
  })
})
