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
import { aRefiningOrder, aTag, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anOwner } from '#shared/testing/roles.ts'
import * as fake from '#providers/moov/fake.ts'
import * as bankLinks from '#db/payments/bank-links/repo.ts'
import * as banks from '#transactions/banks/service.ts'
import * as charges from '#transactions/charges/service.ts'
import type { BankLinkWrite } from '@dorado/contracts'

// A link that staff record by hand (`vendor_form`) has no bank account id of
// ours. It pays a refiner order and nothing else: a payout or a charge on a
// customer's order that names one is refused with 409, and the provider is not
// called. The provider here is the recorder (no live call).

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

async function anOrderOwing(
  c: PoolClient,
  direction: 'purchase' | 'sale',
  user_id: string,
  owed: number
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
  return id
}

// A link made as the vaulted route makes it: no bank account id, the method
// typed in by staff.
const aVendorLink = (user_id: string) =>
  banks.recordVaultedLink(user_id, 'acct_vendor_form', `pm_${aTag()}`)

// A link with a method already held. Only `linked_by` is a parameter, so two
// links made here differ in nothing else.
const aLinkOf = (
  c: PoolClient,
  user_id: string,
  linked_by: BankLinkWrite['linked_by'],
  moov_bank_account_id: string | null = null
) =>
  bankLinks.create(
    {
      user_id,
      provider: 'moov',
      moov_account_id: 'acct_pair',
      moov_bank_account_id,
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

test('a vendor form link named on a payout of the customer purchase order is refused with 409, and the customer own Plaid link is paid', async () => {
  await inWorld(async (c) => {
    const owner = await anOwner(c)
    const customer = await aUser(c)
    const vendor = await aVendorLink(customer.id)
    const plaid = await aLinkOf(c, customer.id, 'plaid')
    const order = await anOrderOwing(c, 'purchase', customer.id, 300)

    await as(
      owner,
      async () => {
        const opened = await openPayout({ order_id: order, rail: 'ACH', bank_link_id: vendor.id })
        assert.equal(opened.status, 201, `opening answered ${opened.status}: ${opened.text}`)

        const refused = await sendPayout(opened.body.id)
        assert.equal(refused.status, 409, `a vendor form link answered ${refused.status}`)
        assert.equal(sentTransfers().length, 0, 'the provider was asked to move money')
        assert.equal((await stateOf(c, opened.body.id)).state, 'Not sent')

        const second = await anOrderOwing(c, 'purchase', customer.id, 120)
        const own = await openPayout({ order_id: second, rail: 'ACH', bank_link_id: plaid.id })
        assert.equal(own.status, 201, own.text)
        const sent = await sendPayout(own.body.id)
        assert.equal(sent.status, 200, `the Plaid link answered ${sent.status}: ${sent.text}`)
        assert.equal(sent.body.state, 'Processing')
        assert.equal(sentTransfers().length, 1)
      },
      'owner'
    )
  })
})

test('a vendor form link named by an owner on a refiner-order payout is sent', async () => {
  await inWorld(async (c) => {
    const owner = await anOwner(c)
    const refiner = await aUser(c)
    const vendor = await aVendorLink(refiner.id)
    const purchase = await anOrder(c, await aUser(c), { direction: 'purchase' })
      .withLots(2, { confirmed: true })
      .withSpots()
      .withTotals({ total: 900 })
    await c.query(`UPDATE orders.orders SET spots_locked = true WHERE id = $1`, [purchase.id])
    const refining = await aRefiningOrder(c, purchase, { direction: 'buy' })

    await as(
      owner,
      async () => {
        const opened = await openPayout({
          refining_order_id: refining.id,
          rail: 'ACH',
          bank_link_id: vendor.id,
        })
        assert.equal(opened.status, 201, `opening answered ${opened.status}: ${opened.text}`)

        const sent = await sendPayout(opened.body.id)
        assert.equal(sent.status, 200, `sending answered ${sent.status}: ${sent.text}`)
        assert.equal(sent.body.state, 'Processing')
        assert.equal(sent.body.bank_link_id, vendor.id)
      },
      'owner'
    )
    const calls = sentTransfers()
    assert.equal(calls.length, 1)
    assert.ok(calls[0]!.detail.includes(vendor.payment_method_id as string))
  })
})

test('a vendor form link named on a charge request for the customer order is refused with 409 and the charge stays due', async () => {
  await inWorld(async (c) => {
    const owner = await anOwner(c)
    const customer = await aUser(c)
    const vendor = await aLinkOf(c, customer.id, 'vendor_form')
    const order = await anOrderOwing(c, 'sale', customer.id, 200)
    const charge = await charges.openCharge({ order_id: order, rail: 'ACH' })

    await as(
      owner,
      async () => {
        const refused = await requestCharge(charge.id, vendor.id)
        assert.equal(refused.status, 409, `a vendor form link answered ${refused.status}`)
      },
      'owner'
    )
    assert.equal(sentTransfers().length, 0, 'the provider was asked to move money')
    const after = await stateOf(c, charge.id)
    assert.equal(after.state, 'Due')
    assert.equal(after.bank_link_id, null)
  })
})

test('the same charge request with a Plaid link, which differs only in how it was linked, is accepted', async () => {
  await inWorld(async (c) => {
    const owner = await anOwner(c)
    const customer = await aUser(c)
    const plaid = await aLinkOf(c, customer.id, 'plaid', 'bank_pair_plaid')
    // A charge draws from the debit method of the bank account of the link.
    fake.offerPaymentMethods('acct_pair', [
      {
        paymentMethodID: 'pm_debit_collect',
        paymentMethodType: 'ach-debit-collect',
        bankAccountID: 'bank_pair_plaid',
        bankName: 'Test Bank',
        lastFourAccountNumber: '4321',
      },
    ])
    const order = await anOrderOwing(c, 'sale', customer.id, 200)
    const charge = await charges.openCharge({ order_id: order, rail: 'ACH' })

    await as(
      owner,
      async () => {
        const requested = await requestCharge(charge.id, plaid.id)
        assert.equal(requested.status, 200, `answered ${requested.status}: ${requested.text}`)
        assert.equal(requested.body.state, 'Processing')
        assert.equal(requested.body.bank_link_id, plaid.id)
      },
      'owner'
    )
    assert.equal(sentTransfers().length, 1)
  })
})
