import { test, beforeEach, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aRefiningOrder, aTag, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'
import * as fake from '#providers/moov/fake.ts'
import * as bankLinks from '#db/payments/bank-links/repo.ts'

// Round 5, rule 3: a refiner order has no customer, so no table says whose
// bank link a payout or a charge on it may use. Until one does, naming or
// using a bank link on a refiner order is the owner's. An employee who holds
// the refiner order, and holds the customer whose link it is, answers 403 on
// each of these, and nothing is written or changed and the provider (the
// recorder here; no live call) is not called:
//   POST /api/payments/payouts with a refining_order_id and a bank_link_id
//   POST /api/payments/payouts/:id/send on a refiner-order payout that holds a link
//   POST /api/payments/charges/:id/request on a refiner-order charge
// PATCH /api/payments/payouts/:id takes a reference or a failure reason and
// cannot carry a bank link, so it has no case here. An owner's answers do not
// change, and neither does an employee's payout with no bank link.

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

// An employee who holds a refiner order that owes money (a buy order holding
// the lots of a finalized purchase) and a customer who has a verified bank
// link; an owner. The employee reaches both the order and the link by the
// ordinary assignment rules, so any refusal below is about the refiner order.
async function world(c: PoolClient) {
  const me = await anEmployee(c)
  const owner = await anOwner(c)
  const customer = await aUser(c)
  await assignTo(c, 'auth.users', customer.id, me.id)
  const link = await aVerifiedLink(c, customer.id)
  const purchase = await anOrder(c, await aUser(c), { direction: 'purchase' })
    .withLots(2, { confirmed: true })
    .withSpots()
    .withTotals({ total: 900 })
  await c.query(`UPDATE orders.orders SET spots_locked = true WHERE id = $1`, [purchase.id])
  const refiner = await aRefiningOrder(c, purchase, { direction: 'buy' })
  await assignTo(c, 'refining.orders', refiner.id, me.id)
  return { me, owner, customer, link, refiner }
}
type World = Awaited<ReturnType<typeof world>>

const transfersOf = async (c: PoolClient, refining_order_id: string): Promise<number> =>
  (
    await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM payments.transfers WHERE refining_order_id = $1`,
      [refining_order_id]
    )
  ).rows[0]!.n

// The whole row, so "unchanged" means every column.
const rowOf = async (c: PoolClient, id: string): Promise<string> =>
  JSON.stringify((await c.query(`SELECT * FROM payments.transfers WHERE id = $1`, [id])).rows[0])

const stateOf = async (c: PoolClient, id: string) =>
  (
    await c.query<{ state: string; bank_link_id: string | null }>(
      `SELECT state, bank_link_id FROM payments.transfers WHERE id = $1`,
      [id]
    )
  ).rows[0]!

const providerCalls = () => fake.recorded().filter((call) => call.what === 'createTransfer').length

const requestWith = (charge_id: string, bank_link_id: string) =>
  request(app).post(`/api/payments/charges/${charge_id}/request`).send({ bank_link_id })

const openPayout = (refining_order_id: string, bank_link_id?: string) =>
  request(app)
    .post('/api/payments/payouts')
    .send({ refining_order_id, rail: 'ACH', ...(bank_link_id ? { bank_link_id } : {}) })

// A payout on the refiner order that holds the customer's link, opened by the
// owner, who may name it.
async function aPayoutHoldingTheLink(c: PoolClient, w: World): Promise<string> {
  let id = ''
  await as(
    w.owner,
    async () => {
      const opened = await openPayout(w.refiner.id, w.link.id)
      assert.equal(
        opened.status,
        201,
        `the owner opening the payout answered ${opened.status}: ${opened.text}`
      )
      id = opened.body.id as string
    },
    'owner'
  )
  assert.equal((await stateOf(c, id)).bank_link_id, w.link.id)
  return id
}

// The charge row is written directly: a request for a charge reads the row,
// the bank link and the wallet, and does not read the refiner order it is for.
async function aChargeOnTheRefinerOrder(c: PoolClient, w: World): Promise<string> {
  return (
    await c.query<{ id: string }>(
      `INSERT INTO payments.transfers (refining_order_id, amount, kind, rail, state)
       VALUES ($1, 500, 'charge', 'ACH', 'Due') RETURNING id`,
      [w.refiner.id]
    )
  ).rows[0]!.id
}

test('an employee naming a bank link on a refiner-order payout is refused with 403 and nothing is written', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.me,
      async () => {
        const refused = await openPayout(w.refiner.id, w.link.id)
        assert.equal(
          refused.status,
          403,
          `an employee naming a customer's link on a refiner-order payout answered ${refused.status}: ${refused.text}`
        )
        assert.equal(await transfersOf(c, w.refiner.id), 0, 'a refused payout was written')
      },
      'employee'
    )
  })
})

test('an owner naming a bank link on a refiner-order payout opens it, with the link on it', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.owner,
      async () => {
        const opened = await openPayout(w.refiner.id, w.link.id)
        assert.equal(opened.status, 201, `the owner answered ${opened.status}: ${opened.text}`)
        assert.equal(opened.body.bank_link_id, w.link.id)
        assert.equal(await transfersOf(c, w.refiner.id), 1)
      },
      'owner'
    )
  })
})

test('an employee sending a refiner-order payout that holds a bank link is refused with 403, the payout is unchanged and the provider is not called', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const payout = await aPayoutHoldingTheLink(c, w)
    const before = await rowOf(c, payout)
    await as(
      w.me,
      async () => {
        const refused = await request(app).post(`/api/payments/payouts/${payout}/send`).send({})
        assert.equal(
          refused.status,
          403,
          `an employee sending a refiner-order payout that holds a link answered ${refused.status}: ${refused.text}`
        )
      },
      'employee'
    )
    assert.equal(await rowOf(c, payout), before, 'a refused send changed the payout')
    assert.equal(providerCalls(), 0, 'the provider was called for a send that was refused')
  })
})

test('an owner sending a refiner-order payout that holds a bank link sends it with one provider transfer', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const payout = await aPayoutHoldingTheLink(c, w)
    await as(
      w.owner,
      async () => {
        const sent = await request(app).post(`/api/payments/payouts/${payout}/send`).send({})
        assert.equal(sent.status, 200, `the owner answered ${sent.status}: ${sent.text}`)
        assert.equal(sent.body.state, 'Processing')
        assert.equal(sent.body.bank_link_id, w.link.id)
      },
      'owner'
    )
    assert.equal(providerCalls(), 1, 'the owner sending it made one provider transfer')
  })
})

test('an employee requesting a refiner-order charge with a bank link is refused with 403, the charge is unchanged and the provider is not called', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const charge = await aChargeOnTheRefinerOrder(c, w)
    const before = await rowOf(c, charge)
    await as(
      w.me,
      async () => {
        const refused = await requestWith(charge, w.link.id)
        assert.equal(
          refused.status,
          403,
          `an employee requesting a refiner-order charge from a customer's link answered ${refused.status}: ${refused.text}`
        )
      },
      'employee'
    )
    assert.equal(await rowOf(c, charge), before, 'a refused request changed the charge')
    assert.equal(providerCalls(), 0, 'the provider was called for a request that was refused')
  })
})

test('an owner requesting a refiner-order charge with a bank link requests it with one provider transfer', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const charge = await aChargeOnTheRefinerOrder(c, w)
    // A charge draws from the debit method of the bank account of the link.
    fake.offerPaymentMethods(w.link.moov_account_id as string, [
      {
        paymentMethodID: 'pm_debit_collect',
        paymentMethodType: 'ach-debit-collect',
        bankAccountID: w.link.moov_bank_account_id,
        bankName: 'Test Bank',
        lastFourAccountNumber: '4321',
      },
    ])
    await as(
      w.owner,
      async () => {
        const requested = await requestWith(charge, w.link.id)
        assert.equal(
          requested.status,
          200,
          `the owner answered ${requested.status}: ${requested.text}`
        )
        assert.equal(requested.body.state, 'Processing')
        assert.equal(requested.body.bank_link_id, w.link.id)
      },
      'owner'
    )
    assert.equal(providerCalls(), 1, 'the owner requesting it made one provider transfer')
  })
})

test('an employee opens a refiner-order payout with no bank link as before, and sending it names no account to pay', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.me,
      async () => {
        const opened = await openPayout(w.refiner.id)
        assert.equal(
          opened.status,
          201,
          `opening with no link answered ${opened.status}: ${opened.text}`
        )
        assert.equal(opened.body.bank_link_id, null)
        assert.equal(opened.body.state, 'Not sent')
        assert.equal(await transfersOf(c, w.refiner.id), 1)
        const before = await rowOf(c, opened.body.id)
        const sent = await request(app)
          .post(`/api/payments/payouts/${opened.body.id}/send`)
          .send({})
        assert.equal(sent.status, 404, `sending it answered ${sent.status}: ${sent.text}`)
        assert.equal(
          await rowOf(c, opened.body.id),
          before,
          'a send with no account changed the payout'
        )
      },
      'employee'
    )
    assert.equal(providerCalls(), 0, 'the provider was called for a payout with no account')
  })
})
