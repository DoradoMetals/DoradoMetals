import { test, beforeEach, afterEach, afterAll, vi } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser, TEST_ROUTING } from '#shared/testing/builders/index.ts'
import { ProviderError } from '#shared/outbound.ts'
import * as fake from '#providers/moov/fake.ts'
import * as plaidFake from '#providers/plaid/fake.ts'
import * as bankLinks from '#db/payments/bank-links/repo.ts'
import * as transfers from '#db/payments/transfers/repo.ts'
import * as banks from '#transactions/banks/service.ts'
import * as charges from '#transactions/charges/service.ts'

// A provider call that is not wrapped in the outbound helper raises its
// ProviderError to the error handler. The answer is 502 with one message, and
// holds neither the provider path nor an account id. The provider here is the
// recorder (no live call), and the errors are made by the tests.

process.env.MOOV_ACCOUNT_ID = 'acct_platform'
process.env.MOOV_WALLET_PAYMENT_METHOD_ID = 'pm_wallet'

await mockSessions()
const { default: app } = await import('#app')

beforeEach(() => {
  fake.reset()
  plaidFake.reset()
})
afterEach(() => {
  vi.restoreAllMocks()
})
afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const admin = { id: TEST_ACTOR.id, name: 'Admin', email: 'admin@dorado.test', role: 'owner' }

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] })

const aFailure = (provider_status: number | null) =>
  new ProviderError(
    `moov refused GET /accounts/acct_zz_marker_17/payment-methods: ${provider_status}`,
    provider_status
  )

function assertProviderErrorAnswer(res: { status: number; text: string; body: unknown }) {
  assert.equal(res.status, 502, `answered ${res.status}: ${res.text}`)
  const body = res.body as { success: boolean; error: { message: string } }
  assert.equal(body.success, false)
  assert.equal(body.error.message, 'payment provider error')
  assert.ok(!res.text.includes('acct_zz_marker_17'), 'an account id reached the client')
  assert.ok(!res.text.includes('payment-methods'), 'the provider path reached the client')
}

test('the list of debit methods of a charge request that Moov refuses is answered 502 with "payment provider error", and the charge stays Due', async () => {
  await inWorld(async (c) => {
    const user = await aUser(c)
    const { rows } = await query<{ id: string }>(
      `INSERT INTO orders.orders (direction, number, user_id)
       VALUES ('sale', nextval('orders.sale_number_seq'), $1) RETURNING id`,
      [user.id],
      c
    )
    await query(
      `INSERT INTO orders.transactions (order_id, total, post_charges_amount) VALUES ($1, 250, 250)`,
      [rows[0]!.id],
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
    const charge = await charges.openCharge({ order_id: rows[0]!.id, rail: 'ACH' })
    vi.spyOn(fake.rails, 'paymentMethods').mockRejectedValueOnce(aFailure(422))

    const res = await as(
      admin,
      () =>
        request(app)
          .post(`/api/payments/charges/${charge.id}/request`)
          .send({ bank_link_id: link.id }),
      'owner'
    )

    assertProviderErrorAnswer(res)
    assert.equal((await transfers.getOne(charge.id, c))?.state, 'Due')
    assert.equal(fake.recorded().filter((call) => call.what === 'createTransfer').length, 0)
  })
})

test('a Plaid link that Moov refuses is answered 502 with "payment provider error", and no link is written', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const caller = { id: customer.id, name: customer.name, email: customer.email, role: 'user' }
    vi.spyOn(fake.rails, 'linkByProcessorToken').mockRejectedValueOnce(aFailure(503))

    const res = await as(caller, () =>
      request(app)
        .post('/api/payments/banks/link')
        .send({ public_token: 'public-sandbox-1', account_id: 'plaid-1', rail: 'ACH' })
    )

    assertProviderErrorAnswer(res)
    assert.deepEqual(await bankLinks.listForUser(customer.id, c), [])
  })
})

test('a verify of micro deposits that Moov refuses is answered 502 with "payment provider error", and the link stays pending', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const caller = { id: customer.id, name: customer.name, email: customer.email, role: 'user' }
    const pending = await banks.linkByMicroDeposits(customer.id, {
      holder_name: 'Test Holder',
      account_type: 'checking',
      routing_number: TEST_ROUTING,
      account_number: '000123456789',
      rail: 'ACH',
    })
    vi.spyOn(fake.rails, 'confirmMicroDeposits').mockRejectedValueOnce(aFailure(null))

    const res = await as(caller, () =>
      request(app)
        .post(`/api/payments/banks/${pending.id}/verify`)
        .send({ amounts: [12, 34] })
    )

    assertProviderErrorAnswer(res)
    assert.equal((await bankLinks.getOne(pending.id, c))?.status, 'pending')
  })
})
