import { test, beforeEach, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aTag, aUser } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'
import * as fake from '#providers/moov/fake.ts'
import * as bankLinks from '#db/payments/bank-links/repo.ts'
import * as charges from '#transactions/charges/service.ts'

// Round 4, rule 2: the bank link named on a payout or on a charge request
// belongs to the customer of the order, whoever asks. An employee also needs
// that link's customer to be one of theirs. Nothing is written and the
// provider is not called for a link that fails either test. The provider here
// is the recorder (no live call).

process.env.MOOV_ACCOUNT_ID = 'acct_platform'
process.env.MOOV_WALLET_PAYMENT_METHOD_ID = 'pm_wallet'

await mockSessions()
const { default: app } = await import('#app')

beforeEach(() => fake.reset())
afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] })

async function anOrderOwing(
  c: PoolClient,
  direction: 'purchase' | 'sale',
  user_id: string,
  owed: number,
  assignee: string
): Promise<string> {
  const sequence = direction === 'sale' ? 'orders.sale_number_seq' : 'orders.purchase_number_seq'
  const { rows } = await query<{ id: string }>(
    `INSERT INTO orders.orders (direction, number, user_id)
     VALUES ($1::orders.direction, nextval('${sequence}'), $2) RETURNING id`,
    [direction, user_id],
    c
  )
  const id = rows[0]!.id
  await query(
    `INSERT INTO orders.transactions (order_id, total, post_charges_amount) VALUES ($1, $2, $2)`,
    [id, owed],
    c
  )
  await assignTo(c, 'orders.orders', id, assignee)
  return id
}

const aVerifiedLink = (c: PoolClient, user_id: string) =>
  bankLinks.create(
    {
      user_id,
      provider: 'moov',
      moov_account_id: `acct_${aTag()}`,
      moov_bank_account_id: `bank_${aTag()}`,
      payment_method_id: `pm_${aTag()}`,
      rail: 'ACH',
      holder_name: 'Test Holder',
      bank_name: 'Test Bank',
      last_four: '4321',
      status: 'verified',
      linked_by: 'plaid',
    },
    c
  )

// Two employees and an owner. `customer` is the customer of the orders and is
// assigned to `me`; `second` is another customer of mine; `theirs` is a
// colleague's; `stranger` is nobody's. Each has one verified bank link.
async function world(c: PoolClient) {
  const me = await anEmployee(c)
  const colleague = await anEmployee(c)
  const owner = await anOwner(c)
  const customer = await aUser(c)
  const second = await aUser(c)
  const theirs = await aUser(c)
  const stranger = await aUser(c)
  await assignTo(c, 'auth.users', customer.id, me.id)
  await assignTo(c, 'auth.users', second.id, me.id)
  await assignTo(c, 'auth.users', theirs.id, colleague.id)
  return {
    me,
    owner,
    customer,
    links: {
      own: await aVerifiedLink(c, customer.id),
      second: await aVerifiedLink(c, second.id),
      theirs: await aVerifiedLink(c, theirs.id),
      stranger: await aVerifiedLink(c, stranger.id),
    },
  }
}

const transfersOf = async (c: PoolClient, order_id: string): Promise<number> =>
  (
    await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM payments.transfers WHERE order_id = $1`,
      [order_id]
    )
  ).rows[0]!.n

const providerCalls = () => fake.recorded().filter((call) => call.what === 'createTransfer').length

const openPayout = (order_id: string, bank_link_id: string) =>
  request(app).post('/api/payments/payouts').send({ order_id, rail: 'ACH', bank_link_id })

test('a payout does not name a bank link of another customer, for an employee or an owner, and writes nothing', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const forEmployee = await anOrderOwing(c, 'purchase', w.customer.id, 300, w.me.id)
    const forOwner = await anOrderOwing(c, 'purchase', w.customer.id, 300, w.me.id)
    await as(
      w.me,
      async () => {
        const colleagues = await openPayout(forEmployee, w.links.theirs.id)
        assert.equal(
          colleagues.status,
          403,
          `a link of a colleague's customer answered ${colleagues.status}`
        )
        const nobodys = await openPayout(forEmployee, w.links.stranger.id)
        assert.equal(
          nobodys.status,
          403,
          `a link of a customer nobody holds answered ${nobodys.status}`
        )
        const another = await openPayout(forEmployee, w.links.second.id)
        assert.equal(
          another.status,
          404,
          `a link of my own customer who is not the customer of the order answered ${another.status}`
        )
        assert.equal(await transfersOf(c, forEmployee), 0, 'a refused payout was written')
      },
      'employee'
    )
    await as(
      w.owner,
      async () => {
        for (const [what, link] of [
          ["a colleague's customer", w.links.theirs],
          ['a customer nobody holds', w.links.stranger],
          ['another customer of an employee', w.links.second],
        ] as const) {
          const refused = await openPayout(forOwner, link.id)
          assert.equal(
            refused.status,
            404,
            `the owner naming the link of ${what} got ${refused.status}`
          )
        }
        assert.equal(await transfersOf(c, forOwner), 0, 'a refused payout was written')
      },
      'owner'
    )
  })
})

test('a payout names the bank link of the customer of the order, for an employee and for an owner', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const forEmployee = await anOrderOwing(c, 'purchase', w.customer.id, 300, w.me.id)
    const forOwner = await anOrderOwing(c, 'purchase', w.customer.id, 300, w.me.id)
    for (const [who, order, role] of [
      [w.me, forEmployee, 'employee'],
      [w.owner, forOwner, 'owner'],
    ] as const) {
      await as(
        who,
        async () => {
          const opened = await openPayout(order, w.links.own.id)
          assert.equal(opened.status, 201, `${role}: ${opened.text}`)
          assert.equal(opened.body.bank_link_id, w.links.own.id)
          assert.equal(await transfersOf(c, order), 1)
        },
        role
      )
    }
  })
})

const openCharge = async (c: PoolClient, user_id: string, assignee: string) => {
  const order = await anOrderOwing(c, 'sale', user_id, 200, assignee)
  return await charges.openCharge({ order_id: order, rail: 'ACH' })
}

const requestCharge = (charge_id: string, bank_link_id: string) =>
  request(app).post(`/api/payments/charges/${charge_id}/request`).send({ bank_link_id })

const stateOf = async (c: PoolClient, transfer_id: string) =>
  (
    await c.query<{ state: string; bank_link_id: string | null }>(
      `SELECT state, bank_link_id FROM payments.transfers WHERE id = $1`,
      [transfer_id]
    )
  ).rows[0]!

test('a charge request does not name a bank link of another customer, for an employee or an owner, and the provider is not called', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const charge = await openCharge(c, w.customer.id, w.me.id)
    await as(
      w.me,
      async () => {
        const colleagues = await requestCharge(charge.id, w.links.theirs.id)
        assert.equal(
          colleagues.status,
          403,
          `a link of a colleague's customer answered ${colleagues.status}`
        )
        const nobodys = await requestCharge(charge.id, w.links.stranger.id)
        assert.equal(
          nobodys.status,
          403,
          `a link of a customer nobody holds answered ${nobodys.status}`
        )
        const another = await requestCharge(charge.id, w.links.second.id)
        assert.equal(
          another.status,
          404,
          `a link of my own customer who is not the customer of the order answered ${another.status}`
        )
      },
      'employee'
    )
    await as(
      w.owner,
      async () => {
        for (const [what, link] of [
          ["a colleague's customer", w.links.theirs],
          ['a customer nobody holds', w.links.stranger],
          ['another customer of an employee', w.links.second],
        ] as const) {
          const refused = await requestCharge(charge.id, link.id)
          assert.equal(
            refused.status,
            404,
            `the owner naming the link of ${what} got ${refused.status}`
          )
        }
      },
      'owner'
    )
    assert.equal(providerCalls(), 0, 'the provider was called for a link that was refused')
    const after = await stateOf(c, charge.id)
    assert.equal(after.state, 'Due', 'a refused request moved the charge')
    assert.equal(after.bank_link_id, null, 'a refused request named a bank link on the charge')
  })
})

test('a charge request names the bank link of the customer of the order, for an employee and for an owner', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    // A charge draws from the debit method of the bank account of the link.
    fake.offerPaymentMethods(w.links.own.moov_account_id as string, [
      {
        paymentMethodID: 'pm_debit_collect',
        paymentMethodType: 'ach-debit-collect',
        bankAccountID: w.links.own.moov_bank_account_id,
        bankName: 'Test Bank',
        lastFourAccountNumber: '4321',
      },
    ])
    for (const [who, role] of [
      [w.me, 'employee'],
      [w.owner, 'owner'],
    ] as const) {
      const charge = await openCharge(c, w.customer.id, w.me.id)
      const before = providerCalls()
      await as(
        who,
        async () => {
          const requested = await requestCharge(charge.id, w.links.own.id)
          assert.equal(requested.status, 200, `${role}: ${requested.text}`)
          assert.equal(requested.body.state, 'Processing')
          assert.equal(requested.body.bank_link_id, w.links.own.id)
        },
        role
      )
      assert.equal(providerCalls(), before + 1, `${role}: one provider transfer per request`)
    }
  })
})
