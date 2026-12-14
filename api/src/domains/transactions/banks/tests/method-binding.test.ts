import { test, beforeEach, afterEach, afterAll, vi } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { Conflict } from '#shared/errors.ts'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aTag, aUser, aVisitor, TEST_ROUTING } from '#shared/testing/builders/index.ts'
import { anOwner } from '#shared/testing/roles.ts'
import * as moovFake from '#providers/moov/fake.ts'
import * as plaidFake from '#providers/plaid/fake.ts'
import type { MoovPaymentMethod } from '#providers/moov/types.ts'
import * as bankLinks from '#db/payments/bank-links/repo.ts'
import * as transfers from '#db/payments/transfers/repo.ts'
import * as banks from '#transactions/banks/service.ts'
import * as payouts from '#transactions/payouts/service.ts'
import type { BankLink } from '@dorado/contracts'

process.env.MOOV_ACCOUNT_ID = 'acct_platform'
process.env.MOOV_WALLET_PAYMENT_METHOD_ID = 'pm_wallet'

await mockSessions()
const { default: app } = await import('#app')

beforeEach(() => {
  moovFake.reset()
  plaidFake.reset()
})
afterEach(() => {
  vi.restoreAllMocks()
})
afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const ACCOUNT = 'acct_platform'
const CREDIT = 'ach-credit-standard'
const DEBIT = 'ach-debit-fund'

// Made-up account numbers. Both end in the same four digits.
const SAME_LAST_FOUR = ['000123456789', '000987656789']

const HERE = [LOCKS.ORDERS, LOCKS.USERS]
const inBinding = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: HERE })

const byNumbers = (user_id: string, account_number: string) =>
  banks.linkByMicroDeposits(user_id, {
    holder_name: 'Test Holder',
    account_type: 'checking',
    routing_number: TEST_ROUTING,
    account_number,
    rail: 'ACH',
  })

const byPlaid = (user_id: string) =>
  banks.linkFromPlaid(user_id, {
    public_token: 'public-sandbox-1',
    account_id: 'plaid-acct-1',
    rail: 'ACH',
  })

// A payment method as Moov offers it: it names the bank account it belongs to.
const offeredFor = (
  link: BankLink,
  paymentMethodID: string,
  paymentMethodType: string = CREDIT
): MoovPaymentMethod => ({
  paymentMethodID,
  paymentMethodType,
  bankName: link.bank_name,
  lastFourAccountNumber: link.last_four,
  bankAccountID: link.moov_bank_account_id,
})

// The one credit method the fake offers for a bank account.
async function creditMethodOf(bank_account_id: string | null): Promise<string> {
  const offered = await moovFake.rails.paymentMethods(ACCOUNT)
  const own = offered.filter(
    (method) => method.bankAccountID === bank_account_id && method.paymentMethodType === CREDIT
  )
  assert.equal(own.length, 1, 'the fake offers no single credit method for this bank account')
  return own[0]!.paymentMethodID
}

const heldBy = async (link_id: string, c: PoolClient): Promise<string | null> =>
  (await bankLinks.getOne(link_id, c))?.payment_method_id ?? null

const sentTransfers = () => moovFake.recorded().filter((call) => call.what === 'createTransfer')

const providerCalls = () => [...moovFake.recorded(), ...plaidFake.recorded()]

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

test('a verified micro deposit link holds its own method, not the first customer method with the same last four', async () => {
  await inBinding(async (c) => {
    const first = await aUser(c)
    const second = await aUser(c)
    const firstLink = await byNumbers(first.id, SAME_LAST_FOUR[0]!)
    const secondLink = await byNumbers(second.id, SAME_LAST_FOUR[1]!)
    assert.equal(firstLink.last_four, secondLink.last_four)

    moovFake.offerPaymentMethods(ACCOUNT, [offeredFor(firstLink, 'pm_first_credit')])
    const verified = await banks.verifyMicroDeposits(second.id, secondLink.id, {
      amounts: [12, 34],
    })

    assert.notEqual(
      verified.payment_method_id,
      'pm_first_credit',
      "the second customer's link was given the first customer's method"
    )
    assert.equal(verified.payment_method_id, await creditMethodOf(secondLink.moov_bank_account_id))
  })
})

test('two Plaid links with the same last four each hold their own method after the Pay to lists', async () => {
  await inBinding(async (c) => {
    const first = await aUser(c)
    const second = await aUser(c)
    const firstLink = await byPlaid(first.id)
    const secondLink = await byPlaid(second.id)
    assert.equal(firstLink.last_four, secondLink.last_four)

    moovFake.offerPaymentMethods(ACCOUNT, [
      offeredFor(firstLink, 'pm_first_credit'),
      offeredFor(secondLink, 'pm_second_credit'),
    ])
    await payouts.payTo(second.id)
    await payouts.payTo(first.id)

    assert.equal(await heldBy(secondLink.id, c), 'pm_second_credit')
    assert.equal(await heldBy(firstLink.id, c), 'pm_first_credit')
  })
})

test('a bank account offered a debit method then a credit method holds the credit method', async () => {
  await inBinding(async (c) => {
    const user = await aUser(c)
    const link = await byPlaid(user.id)

    moovFake.offerPaymentMethods(ACCOUNT, [
      offeredFor(link, 'pm_debit', DEBIT),
      offeredFor(link, 'pm_credit', CREDIT),
    ])
    await payouts.payTo(user.id)

    assert.equal(await heldBy(link.id, c), 'pm_credit')
  })
})

test('a method of another bank account with the same last four is not bound, and a payout to the link is refused', async () => {
  await inBinding(async (c) => {
    const user = await aUser(c)
    const link = await byPlaid(user.id)
    moovFake.offerPaymentMethods(ACCOUNT, [
      { ...offeredFor(link, 'pm_other_account'), bankAccountID: 'bank_of_somebody_else' },
    ])

    const listed = await payouts.payTo(user.id)
    assert.equal(listed.length, 1)
    assert.equal(await heldBy(link.id, c), null)

    const order = await aPurchase(c, user.id, 300)
    const opened = await payouts.openPayout({ order_id: order, rail: 'ACH', bank_link_id: link.id })
    await assert.rejects(
      async () => await payouts.sendPayout(opened.id),
      (error: unknown) => error instanceof Conflict
    )
    assert.equal(sentTransfers().length, 0)
    assert.equal((await transfers.getOne(opened.id, c))?.state, 'Not sent')
  })
})

test('a payout to the second customer goes to the method of the second customer bank account', async () => {
  await inBinding(async (c) => {
    const first = await aUser(c)
    const second = await aUser(c)
    const firstLink = await byPlaid(first.id)
    const secondLink = await byPlaid(second.id)
    moovFake.offerPaymentMethods(ACCOUNT, [
      offeredFor(firstLink, 'pm_first_credit'),
      offeredFor(secondLink, 'pm_second_credit'),
    ])
    await payouts.payTo(second.id)
    await payouts.payTo(first.id)

    const order = await aPurchase(c, second.id, 450)
    const opened = await payouts.openPayout({
      order_id: order,
      rail: 'ACH',
      bank_link_id: secondLink.id,
    })
    const sent = await payouts.sendPayout(opened.id)
    assert.equal(sent.state, 'Processing')

    const calls = sentTransfers()
    assert.equal(calls.length, 1)
    // The fake writes the destination method of a transfer into its record.
    assert.ok(
      calls[0]!.detail.includes('pm_second_credit'),
      "the transfer was not sent to the second customer's method"
    )
    assert.ok(
      !calls[0]!.detail.includes('pm_first_credit'),
      "the transfer was sent to the first customer's method"
    )
  })
})

test('a payout whose named bank link belongs to another customer is refused, and the customer own link is paid', async () => {
  await inBinding(async (c) => {
    const owner = await aUser(c)
    const other = await aUser(c)
    const otherLink = await bankLinks.create(
      {
        user_id: other.id,
        provider: 'moov',
        moov_account_id: ACCOUNT,
        moov_bank_account_id: 'bank_of_the_other_customer',
        payment_method_id: 'pm_other_customer',
        rail: 'ACH',
        holder_name: 'Test Holder',
        bank_name: 'Test Bank',
        last_four: '4417',
        status: 'verified',
        linked_by: 'plaid',
      },
      c
    )
    const order = await aPurchase(c, owner.id, 300)
    const named = await transfers.create(
      {
        order_id: order,
        refining_order_id: null,
        kind: 'payout',
        rail: 'ACH',
        state: 'Not sent',
        amount: 300,
        counterparty_user_id: owner.id,
        details_id: null,
        bank_link_id: otherLink.id,
        provider: null,
        provider_ref: null,
        reference: 'PO-1',
        idempotency_key: null,
        override_reason: null,
      },
      c
    )

    await assert.rejects(
      async () => await payouts.sendPayout(named!.id),
      (error: unknown) => error instanceof Conflict,
      "a payout was sent to another customer's bank link"
    )
    assert.equal(sentTransfers().length, 0)
    assert.equal((await transfers.getOne(named!.id, c))?.state, 'Not sent')

    const ownLink = await bankLinks.create(
      {
        user_id: owner.id,
        provider: 'moov',
        moov_account_id: ACCOUNT,
        moov_bank_account_id: 'bank_of_the_owner',
        payment_method_id: 'pm_owner',
        rail: 'ACH',
        holder_name: 'Test Holder',
        bank_name: 'Test Bank',
        last_four: '4418',
        status: 'verified',
        linked_by: 'plaid',
      },
      c
    )
    const ownOrder = await aPurchase(c, owner.id, 120)
    const opened = await payouts.openPayout({
      order_id: ownOrder,
      rail: 'ACH',
      bank_link_id: ownLink.id,
    })
    const sent = await payouts.sendPayout(opened.id)
    assert.equal(sent.state, 'Processing')
    assert.equal(sentTransfers().length, 1)
  })
})

test('an anonymous session that posts micro deposits gets 403 and Moov is not called', async () => {
  await inBinding(async (c) => {
    const visitor = await aVisitor(c)

    const res = await as(visitor, () =>
      request(app).post('/api/payments/banks/micro_deposits').send({
        holder_name: 'A Visitor',
        account_type: 'checking',
        routing_number: TEST_ROUTING,
        account_number: SAME_LAST_FOUR[0],
        rail: 'ACH',
      })
    )

    assert.equal(res.status, 403, `answered ${res.status} for an anonymous session`)
    assert.equal(
      moovFake.recorded().filter((call) => call.what === 'linkByNumbers').length,
      0,
      'a bank account was sent to Moov for an anonymous session'
    )
    assert.deepEqual(await bankLinks.listForUser(visitor.id, c), [])
  })
})

test('an anonymous session that posts for a link token gets 403 and no provider is called', async () => {
  await inBinding(async (c) => {
    const visitor = await aVisitor(c)

    const res = await as(visitor, () =>
      request(app).post('/api/payments/banks/link_token').send({})
    )

    assert.equal(res.status, 403, `answered ${res.status} for an anonymous session`)
    assert.deepEqual(providerCalls(), [])
  })
})

test('an anonymous session that posts a Plaid link gets 403 and no provider is called', async () => {
  await inBinding(async (c) => {
    const visitor = await aVisitor(c)

    const res = await as(visitor, () =>
      request(app)
        .post('/api/payments/banks/link')
        .send({ public_token: 'public-sandbox-1', account_id: 'plaid-acct-1', rail: 'ACH' })
    )

    assert.equal(res.status, 403, `answered ${res.status} for an anonymous session`)
    assert.deepEqual(providerCalls(), [])
    assert.deepEqual(await bankLinks.listForUser(visitor.id, c), [])
  })
})

test('an anonymous session that posts to verify a bank link gets 403 and no provider is called', async () => {
  await inBinding(async (c) => {
    const customer = await aUser(c)
    const link = await byNumbers(customer.id, SAME_LAST_FOUR[0]!)
    const visitor = await aVisitor(c)
    const before = providerCalls().length

    const res = await as(visitor, () =>
      request(app)
        .post(`/api/payments/banks/${link.id}/verify`)
        .send({ amounts: [12, 34] })
    )

    assert.equal(res.status, 403, `answered ${res.status} for an anonymous session`)
    assert.deepEqual(providerCalls().slice(before), [])
    const held = await bankLinks.getOne(link.id, c)
    assert.equal(held?.status, 'pending')
    assert.equal(held?.payment_method_id, null)
  })
})

test('one customer with links on two Moov accounts has each link bound from its own account', async () => {
  await inBinding(async (c) => {
    const user = await aUser(c)
    const onPlatform = await byPlaid(user.id)
    const onSecond = await bankLinks.create(
      {
        user_id: user.id,
        provider: 'moov',
        moov_account_id: 'acct_second',
        moov_bank_account_id: 'bank_on_second_account',
        payment_method_id: null,
        rail: 'ACH',
        holder_name: 'Test Holder',
        bank_name: 'Test Bank',
        last_four: '4417',
        status: 'verified',
        linked_by: 'plaid',
      },
      c
    )

    moovFake.offerPaymentMethods(ACCOUNT, [offeredFor(onPlatform, 'pm_platform_credit')])
    moovFake.offerPaymentMethods('acct_second', [offeredFor(onSecond, 'pm_second_credit')])
    await payouts.payTo(user.id)

    assert.equal(await heldBy(onPlatform.id, c), 'pm_platform_credit')
    assert.equal(await heldBy(onSecond.id, c), 'pm_second_credit')
    const asked = moovFake
      .recorded()
      .filter((call) => call.what === 'paymentMethods')
      .map((call) => call.detail)
    assert.ok(asked.includes(ACCOUNT), 'the platform account was not asked for its methods')
    assert.ok(asked.includes('acct_second'), 'the second account was not asked for its methods')
  })
})

test('a Plaid link with no method offered by the test gets the method the fake made for it', async () => {
  await inBinding(async (c) => {
    const user = await aUser(c)
    const link = await byPlaid(user.id)
    assert.equal(link.payment_method_id, null)

    await payouts.payTo(user.id)

    const held = await heldBy(link.id, c)
    assert.ok(held, 'the link holds no method after the Pay to list')
    assert.equal(held, await creditMethodOf(link.moov_bank_account_id))
  })
})

test('verifying micro deposits for a link with no matching method returns the link with no method and raises nothing', async () => {
  await inBinding(async (c) => {
    const user = await aUser(c)
    const pending = await byNumbers(user.id, SAME_LAST_FOUR[0]!)
    // FEDNOW has no entry in the rail table, so no method can match.
    assert.ok(await bankLinks.update(pending.id, { rail: 'FEDNOW' }, c))

    const verified = await banks.verifyMicroDeposits(user.id, pending.id, { amounts: [12, 34] })

    assert.equal(verified.id, pending.id)
    assert.equal(verified.status, 'verified')
    assert.equal(verified.payment_method_id, null)
    assert.equal(await heldBy(pending.id, c), null)
  })
})

test('two links of one customer on the same bank account are both listed by Pay to with a 200, and one holds the method', async () => {
  await inBinding(async (c) => {
    const owner = await anOwner(c)
    const user = await aUser(c)
    const sameBankAccount = () =>
      bankLinks.create(
        {
          user_id: user.id,
          provider: 'moov',
          moov_account_id: ACCOUNT,
          moov_bank_account_id: 'bank_held_by_two_links',
          payment_method_id: null,
          rail: 'ACH',
          holder_name: 'Test Holder',
          bank_name: 'Test Bank',
          last_four: '4417',
          status: 'verified',
          linked_by: 'plaid',
        },
        c
      )
    const first = await sameBankAccount()
    const second = await sameBankAccount()
    moovFake.offerPaymentMethods(ACCOUNT, [offeredFor(first, 'pm_shared_credit')])

    const res = await as(
      owner,
      () => request(app).get('/api/payments/payouts/pay_to').query({ user_id: user.id }),
      'owner'
    )

    assert.equal(res.status, 200, `answered ${res.status}: ${res.text}`)
    assert.equal(res.body.length, 2, 'both links are listed')
    const held = [await heldBy(first.id, c), await heldBy(second.id, c)]
    assert.deepEqual(
      held.filter((method) => method !== null),
      ['pm_shared_credit']
    )
    assert.equal(held.filter((method) => method === null).length, 1, 'both links hold a method')
  })
})

test('a second verify of a verified link that holds its method answers as the first did, changes nothing and calls nothing', async () => {
  await inBinding(async (c) => {
    const user = await aUser(c)
    const pending = await byNumbers(user.id, SAME_LAST_FOUR[0]!)
    const first = await banks.verifyMicroDeposits(user.id, pending.id, { amounts: [12, 34] })
    assert.equal(first.status, 'verified')
    assert.equal(first.payment_method_id, await creditMethodOf(pending.moov_bank_account_id))
    const calls = moovFake.recorded().length

    const second = await banks.verifyMicroDeposits(user.id, pending.id, { amounts: [12, 34] })

    assert.equal(
      second.payment_method_id,
      first.payment_method_id,
      'the second verify moved the method'
    )
    assert.deepEqual(second, first, 'the second answer is not the first')
    // The row as a whole: status, method and updated_at.
    assert.deepEqual(
      await bankLinks.getOne(pending.id, c),
      first,
      'the second verify wrote the row'
    )
    assert.equal(moovFake.recorded().length, calls, 'the second verify called Moov again')
  })
})

// A method that any link holds stays with that link, whoever's link it is.
const aLinkOnBank = (
  c: PoolClient,
  user_id: string,
  moov_bank_account_id: string,
  payment_method_id: string | null
) =>
  bankLinks.create(
    {
      user_id,
      provider: 'moov',
      moov_account_id: ACCOUNT,
      moov_bank_account_id,
      payment_method_id,
      rail: 'ACH',
      holder_name: 'Test Holder',
      bank_name: 'Test Bank',
      last_four: '4417',
      status: 'verified',
      linked_by: 'plaid',
    },
    c
  )

test('Pay to leaves a link unbound when a link of another customer holds its method, and raises nothing', async () => {
  await inBinding(async (c) => {
    const first = await aUser(c)
    const second = await aUser(c)
    const holder = await aLinkOnBank(c, first.id, 'bank_seen_by_two_customers', 'pm_held_by_first')
    const waiting = await aLinkOnBank(c, second.id, 'bank_seen_by_two_customers', null)
    moovFake.offerPaymentMethods(ACCOUNT, [offeredFor(holder, 'pm_held_by_first')])

    const listed = await payouts.payTo(second.id)

    assert.deepEqual(
      listed.map((link) => [link.id, link.payment_method_id]),
      [[waiting.id, null]]
    )
    assert.equal(await heldBy(waiting.id, c), null)
    assert.equal(await heldBy(holder.id, c), 'pm_held_by_first', 'the method left its link')
  })
})

test('Pay to binds a link to its own method while a link of another customer holds a method of another bank account', async () => {
  await inBinding(async (c) => {
    const first = await aUser(c)
    const second = await aUser(c)
    const holder = await aLinkOnBank(c, first.id, 'bank_of_first', 'pm_held_by_first')
    const waiting = await aLinkOnBank(c, second.id, 'bank_of_second', null)
    moovFake.offerPaymentMethods(ACCOUNT, [
      offeredFor(holder, 'pm_held_by_first'),
      offeredFor(waiting, 'pm_of_second'),
    ])

    await payouts.payTo(second.id)

    assert.equal(await heldBy(waiting.id, c), 'pm_of_second')
    assert.equal(await heldBy(holder.id, c), 'pm_held_by_first')
  })
})

test('a verify of micro deposits on a link whose method another link holds answers as a verify does, with the link verified and unbound', async () => {
  await inBinding(async (c) => {
    const first = await aUser(c)
    const second = await aUser(c)
    await aLinkOnBank(c, first.id, 'bank_of_first', 'pm_taken')
    const pending = await byNumbers(second.id, SAME_LAST_FOUR[0]!)
    vi.spyOn(moovFake.rails, 'paymentMethods').mockResolvedValue([offeredFor(pending, 'pm_taken')])

    const verified = await banks.verifyMicroDeposits(second.id, pending.id, { amounts: [12, 34] })

    assert.equal(verified.id, pending.id)
    assert.equal(verified.status, 'verified')
    assert.equal(verified.payment_method_id, null)
    assert.equal(await heldBy(pending.id, c), null)
  })
})

test('Pay to leaves out a link that staff recorded by hand when another link of the customer is bound in the same call', async () => {
  await inBinding(async (c) => {
    const user = await aUser(c)
    const byHand = await banks.recordVaultedLink(user.id, 'acct_vendor_form', `pm_${aTag()}`)
    const waiting = await byPlaid(user.id)
    assert.equal(waiting.payment_method_id, null)

    const listed = await payouts.payTo(user.id)

    assert.deepEqual(
      listed.map((link) => link.id),
      [waiting.id],
      'the list offers a link that staff recorded by hand'
    )
    assert.ok(listed[0]!.payment_method_id, 'the other link was not bound in the same call')
    assert.ok(await bankLinks.getOne(byHand.id, c), 'the link recorded by hand was removed')
  })
})
