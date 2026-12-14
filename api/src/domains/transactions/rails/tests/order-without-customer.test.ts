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
import { anOwner } from '#shared/testing/roles.ts'
import * as fake from '#providers/moov/fake.ts'
import * as bankLinks from '#db/payments/bank-links/repo.ts'
import * as charges from '#transactions/charges/service.ts'
import type { BankLinkWrite } from '@dorado/contracts'

// An order with no customer has nobody a bank link could belong to. A payout
// or a charge on it that names any bank link is refused with 409, and the
// provider is not called. The provider here is the recorder (no live call).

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

const sentTransfers = () => fake.recorded().filter((call) => call.what === 'createTransfer')

// The order row has no user. No route makes one, so the row is written here.
async function anOrderWithNoCustomer(
  c: PoolClient,
  direction: 'purchase' | 'sale',
  owed: number
): Promise<string> {
  const sequence = direction === 'sale' ? 'orders.sale_number_seq' : 'orders.purchase_number_seq'
  const { rows } = await query<{ id: string }>(
    `INSERT INTO orders.orders (direction, number, user_id)
     VALUES ($1::orders.direction, nextval('${sequence}'), NULL) RETURNING id`,
    [direction],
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

// A verified link with a method already held. Only `linked_by` is a parameter.
const aLinkOf = (c: PoolClient, user_id: string, linked_by: BankLinkWrite['linked_by']) =>
  bankLinks.create(
    {
      user_id,
      provider: 'moov',
      moov_account_id: 'acct_pair',
      moov_bank_account_id: null,
      payment_method_id: `pm_${aTag()}`,
      rail: 'ACH',
      holder_name: 'Test Holder',
      bank_name: null,
      last_four: null,
      status: 'verified',
      linked_by,
    },
    c
  )

const stateOf = async (c: PoolClient, id: string) =>
  (
    await c.query<{ state: string; bank_link_id: string | null }>(
      `SELECT state, bank_link_id FROM payments.transfers WHERE id = $1`,
      [id]
    )
  ).rows[0]!

const openPayout = (body: object) => request(app).post('/api/payments/payouts').send(body)
const sendPayout = (id: string) => request(app).post(`/api/payments/payouts/${id}/send`).send({})
const requestCharge = (id: string, bank_link_id: string) =>
  request(app).post(`/api/payments/charges/${id}/request`).send({ bank_link_id })

test('a payout of an order with no customer that names a Plaid link of some customer is refused with 409 on send', async () => {
  await inWorld(async (c) => {
    const owner = await anOwner(c)
    const somebody = await aUser(c)
    const plaid = await aLinkOf(c, somebody.id, 'plaid')
    const order = await anOrderWithNoCustomer(c, 'purchase', 300)

    await as(
      owner,
      async () => {
        const opened = await openPayout({ order_id: order, rail: 'ACH', bank_link_id: plaid.id })
        assert.equal(opened.status, 201, `opening answered ${opened.status}: ${opened.text}`)
        assert.equal(opened.body.counterparty_user_id, null)

        const refused = await sendPayout(opened.body.id)
        assert.equal(refused.status, 409, `a Plaid link answered ${refused.status}`)
        assert.equal(sentTransfers().length, 0, 'the provider was asked to move money')
        assert.equal((await stateOf(c, opened.body.id)).state, 'Not sent')
      },
      'owner'
    )
  })
})

test('a payout of an order with no customer that names a vendor form link is refused with 409 on send', async () => {
  await inWorld(async (c) => {
    const owner = await anOwner(c)
    const somebody = await aUser(c)
    const vendor = await aLinkOf(c, somebody.id, 'vendor_form')
    const order = await anOrderWithNoCustomer(c, 'purchase', 300)

    await as(
      owner,
      async () => {
        const opened = await openPayout({ order_id: order, rail: 'ACH', bank_link_id: vendor.id })
        assert.equal(opened.status, 201, `opening answered ${opened.status}: ${opened.text}`)

        const refused = await sendPayout(opened.body.id)
        assert.equal(refused.status, 409, `a vendor form link answered ${refused.status}`)
        assert.equal(sentTransfers().length, 0, 'the provider was asked to move money')
        assert.equal((await stateOf(c, opened.body.id)).state, 'Not sent')
      },
      'owner'
    )
  })
})

test('a charge on an order with no customer that names a Plaid link is refused with 409 and stays due', async () => {
  await inWorld(async (c) => {
    const owner = await anOwner(c)
    const somebody = await aUser(c)
    const plaid = await aLinkOf(c, somebody.id, 'plaid')
    const order = await anOrderWithNoCustomer(c, 'sale', 200)
    const charge = await charges.openCharge({ order_id: order, rail: 'ACH' })
    assert.equal(charge.counterparty_user_id, null)

    await as(
      owner,
      async () => {
        const refused = await requestCharge(charge.id, plaid.id)
        assert.equal(refused.status, 409, `a Plaid link answered ${refused.status}`)
      },
      'owner'
    )
    assert.equal(sentTransfers().length, 0, 'the provider was asked to move money')
    const after = await stateOf(c, charge.id)
    assert.equal(after.state, 'Due')
    assert.equal(after.bank_link_id, null)
  })
})
