import { test, beforeEach, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser } from '#shared/testing/builders/index.ts'
import { aSessionRow } from '#accounts/auth/tests/harness.ts'
import { STEP_UP_FRESH_SECONDS } from '#accounts/auth/rules.ts'
import * as fake from '#providers/moov/fake.ts'
import * as bankLinks from '#db/payments/bank-links/repo.ts'
import * as transfers from '#db/payments/transfers/repo.ts'
import * as charges from '#transactions/charges/service.ts'

// A charge whose request had no answer is requested again over HTTP with a
// reason and a fresh session. The provider here is the recorder (no live call).

process.env.MOOV_ACCOUNT_ID = 'acct_platform'
process.env.MOOV_WALLET_PAYMENT_METHOD_ID = 'pm_wallet'

await mockSessions()
const { default: app } = await import('#app')

beforeEach(() => fake.reset())
afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const OVERRIDE_REASON = 'staff checked this with the customer by phone'
const admin = { id: TEST_ACTOR.id, name: 'Admin', email: 'admin@dorado.test', role: 'owner' }
const withSession = <T>(session_id: string, fn: () => Promise<T>) =>
  as({ ...admin, session_id }, fn, 'owner')

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] })

const sentTransfers = () => fake.recorded().filter((call) => call.what === 'createTransfer')

// A charge whose request had no answer: Moov made the transfer and the answer was lost.
async function anUnknownCharge(c: PoolClient) {
  const user = await aUser(c)
  const { rows } = await query<{ id: string }>(
    `INSERT INTO orders.orders (direction, number, user_id)
     VALUES ('sale', nextval('orders.sale_number_seq'), $1) RETURNING id`,
    [user.id],
    c
  )
  const order = rows[0]!.id
  await query(
    `INSERT INTO orders.transactions (order_id, total, post_charges_amount) VALUES ($1, 400, 400)`,
    [order],
    c
  )
  const link = await bankLinks.create(
    {
      user_id: user.id,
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
  fake.offerPaymentMethods('acct_customer', [
    {
      paymentMethodID: 'pm_customer_debit',
      paymentMethodType: 'ach-debit-collect',
      bankAccountID: 'bank_1',
      bankName: 'Test Bank',
      lastFourAccountNumber: '4321',
    },
  ])
  const opened = await charges.openCharge({ order_id: order, rail: 'ACH' })
  fake.failNextTransfer(null)
  await charges.requestCharge(opened.id, link.id)
  return { link, opened }
}

const requestAgain = (id: string, body: object) =>
  request(app).post(`/api/payments/charges/${id}/request`).send(body)

test('a charge whose request had no answer is requested again over HTTP with a reason and a fresh session, and the answer is 200', async () => {
  await inWorld(async (c) => {
    const { link, opened } = await anUnknownCharge(c)

    await withSession(await aSessionRow(c, TEST_ACTOR.id, 0), async () => {
      const resent = await requestAgain(opened.id, {
        bank_link_id: link.id,
        override_reason: OVERRIDE_REASON,
      })
      assert.equal(resent.status, 200, `answered ${resent.status}: ${resent.text}`)
      assert.equal(resent.body.state, 'Processing')
      assert.ok(resent.body.provider_ref)
      assert.equal(resent.body.failure_reason, null)
    })

    const row = await transfers.getOne(opened.id, c)
    assert.equal(row?.override_reason, OVERRIDE_REASON)
    assert.equal(sentTransfers().length, 2)
    assert.equal(fake.transfersHeld().length, 1)
  })
})

test('a charge whose request had no answer is refused over HTTP with 403 for a reason without a fresh session, and nothing more is sent', async () => {
  await inWorld(async (c) => {
    const { link, opened } = await anUnknownCharge(c)

    await withSession(await aSessionRow(c, TEST_ACTOR.id, STEP_UP_FRESH_SECONDS + 60), async () => {
      const refused = await requestAgain(opened.id, {
        bank_link_id: link.id,
        override_reason: OVERRIDE_REASON,
      })
      assert.equal(refused.status, 403, `answered ${refused.status}: ${refused.text}`)
    })

    assert.equal(sentTransfers().length, 1)
    assert.equal((await transfers.getOne(opened.id, c))?.state, 'Processing')
  })
})

test('a charge whose request had no answer is refused over HTTP with 409 for a request with no reason', async () => {
  await inWorld(async (c) => {
    const { link, opened } = await anUnknownCharge(c)

    await withSession(await aSessionRow(c, TEST_ACTOR.id, 0), async () => {
      const refused = await requestAgain(opened.id, { bank_link_id: link.id })
      assert.equal(refused.status, 409, `answered ${refused.status}: ${refused.text}`)
    })

    assert.equal(sentTransfers().length, 1)
  })
})
