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
import { aRefiningOrder, aTag, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'
import { aSessionRow } from '#accounts/auth/tests/harness.ts'
import { STEP_UP_FRESH_SECONDS } from '#accounts/auth/rules.ts'
import * as fake from '#providers/moov/fake.ts'
import * as bankLinks from '#db/payments/bank-links/repo.ts'
import * as charges from '#transactions/charges/service.ts'
import * as payouts from '#transactions/payouts/service.ts'

// A payout or a charge that is Processing and holds no provider reference has
// no answer from Moov: Moov may hold its transfer. Failing it by hand needs a
// reason and a fresh session. Every other failure by hand is as it was. The
// provider here is the recorder (no live call).

process.env.MOOV_ACCOUNT_ID = 'acct_platform'
process.env.MOOV_WALLET_PAYMENT_METHOD_ID = 'pm_wallet'

await mockSessions()
const { default: app } = await import('#app')

beforeEach(() => fake.reset())
afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const UNKNOWN_REASON = 'provider outcome unknown - resend this row, do not open a new one'
const OVERRIDE_REASON = 'staff checked this with the customer by phone'
const BY_HAND = 'closed by hand'

const admin = { id: TEST_ACTOR.id, name: 'Admin', email: 'admin@dorado.test', role: 'owner' }
const withSession = <T>(session_id: string, fn: () => Promise<T>) =>
  as({ ...admin, session_id }, fn, 'owner')

const freshSession = (c: PoolClient) => aSessionRow(c, TEST_ACTOR.id, 0)
const staleSession = (c: PoolClient) => aSessionRow(c, TEST_ACTOR.id, STEP_UP_FRESH_SECONDS + 60)

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] })

type Row = {
  state: string
  provider_ref: string | null
  failure_reason: string | null
  override_reason: string | null
}

const rowOf = async (c: PoolClient, id: string): Promise<Row> =>
  (
    await query<Row>(
      `SELECT state, provider_ref, failure_reason, override_reason
         FROM payments.transfers WHERE id = $1`,
      [id],
      c
    )
  ).rows[0]!

async function anOrderOf(
  c: PoolClient,
  direction: 'purchase' | 'sale',
  user_id: string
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
    `INSERT INTO orders.transactions (order_id, total, post_charges_amount) VALUES ($1, 300, 300)`,
    [id],
    c
  )
  return id
}

// How far the row went: opened and not sent, sent and answered (it holds a
// reference), or sent and never answered (it holds none).
type How = 'opened' | 'answered' | 'unanswered'

const aLink = (c: PoolClient, user_id: string) =>
  bankLinks.create(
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

async function aPayoutRow(c: PoolClient, how: How): Promise<string> {
  const user = await aUser(c)
  const order = await anOrderOf(c, 'purchase', user.id)
  const link = await aLink(c, user.id)
  const opened = await payouts.openPayout({ order_id: order, rail: 'ACH', bank_link_id: link.id })
  if (how === 'opened') return opened.id
  if (how === 'unanswered') fake.failNextTransfer(null)
  await payouts.sendPayout(opened.id)
  return opened.id
}

async function aChargeRow(c: PoolClient, how: How): Promise<string> {
  const user = await aUser(c)
  const order = await anOrderOf(c, 'sale', user.id)
  const link = await aLink(c, user.id)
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
  if (how === 'opened') return opened.id
  if (how === 'unanswered') fake.failNextTransfer(null)
  await charges.requestCharge(opened.id, link.id)
  return opened.id
}

const KINDS = [
  { name: 'payout', path: '/api/payments/payouts', make: aPayoutRow },
  { name: 'charge', path: '/api/payments/charges', make: aChargeRow },
] as const

for (const kind of KINDS) {
  const patch = (id: string, body: object) => request(app).patch(`${kind.path}/${id}`).send(body)

  test(`failing a ${kind.name} by hand that is Processing with no provider reference is refused with 409 without a reason, and the row is unchanged`, async () => {
    await inWorld(async (c) => {
      const id = await kind.make(c, 'unanswered')
      assert.equal((await rowOf(c, id)).state, 'Processing')
      assert.equal((await rowOf(c, id)).provider_ref, null)

      await withSession(await freshSession(c), async () => {
        const refused = await patch(id, { failure_reason: BY_HAND })
        assert.equal(refused.status, 409, `answered ${refused.status}: ${refused.text}`)
      })

      const row = await rowOf(c, id)
      assert.equal(row.state, 'Processing')
      assert.equal(row.failure_reason, UNKNOWN_REASON)
    })
  })

  test(`failing a ${kind.name} by hand that is Processing with no provider reference is refused with 403 for a reason without a fresh session`, async () => {
    await inWorld(async (c) => {
      const id = await kind.make(c, 'unanswered')

      await withSession(await staleSession(c), async () => {
        const refused = await patch(id, {
          failure_reason: BY_HAND,
          override_reason: OVERRIDE_REASON,
        })
        assert.equal(refused.status, 403, `answered ${refused.status}: ${refused.text}`)
      })

      const row = await rowOf(c, id)
      assert.equal(row.state, 'Processing')
      assert.equal(row.override_reason, null)
    })
  })

  test(`failing a ${kind.name} by hand that is Processing with no provider reference is done with a reason and a fresh session, and the reason is on the row`, async () => {
    await inWorld(async (c) => {
      const id = await kind.make(c, 'unanswered')

      await withSession(await freshSession(c), async () => {
        const done = await patch(id, {
          failure_reason: BY_HAND,
          override_reason: OVERRIDE_REASON,
        })
        assert.equal(done.status, 200, `answered ${done.status}: ${done.text}`)
        assert.equal(done.body.state, 'Failed')
      })

      const row = await rowOf(c, id)
      assert.equal(row.state, 'Failed')
      assert.equal(row.failure_reason, BY_HAND)
      assert.equal(row.override_reason, OVERRIDE_REASON)
    })
  })

  test(`a ${kind.name} PATCH that holds only an override reason names no field and is refused with 422`, async () => {
    await inWorld(async (c) => {
      const id = await kind.make(c, 'unanswered')

      await withSession(await freshSession(c), async () => {
        const refused = await patch(id, { override_reason: OVERRIDE_REASON })
        assert.equal(refused.status, 422, `answered ${refused.status}: ${refused.text}`)
      })

      assert.equal((await rowOf(c, id)).state, 'Processing')
    })
  })

  test(`failing a ${kind.name} by hand that was never sent needs no reason`, async () => {
    await inWorld(async (c) => {
      const id = await kind.make(c, 'opened')

      await withSession(await staleSession(c), async () => {
        const done = await patch(id, { failure_reason: BY_HAND })
        assert.equal(done.status, 200, `answered ${done.status}: ${done.text}`)
      })

      const row = await rowOf(c, id)
      assert.equal(row.state, 'Failed')
      assert.equal(row.override_reason, null)
    })
  })

  test(`failing a ${kind.name} by hand that is Processing and holds a provider reference needs no reason`, async () => {
    await inWorld(async (c) => {
      const id = await kind.make(c, 'answered')
      assert.ok((await rowOf(c, id)).provider_ref, 'the row holds no provider reference')

      await withSession(await staleSession(c), async () => {
        const done = await patch(id, { failure_reason: BY_HAND })
        assert.equal(done.status, 200, `answered ${done.status}: ${done.text}`)
      })

      const row = await rowOf(c, id)
      assert.equal(row.state, 'Failed')
      assert.equal(row.override_reason, null)
    })
  })
}

// ---------------------------------------------------------------------------
// A refiner order has no customer for a bank link to belong to, so the send of
// a row that holds a link is the owner's. So is the override that fails such a
// row by hand while it has no answer.
// ---------------------------------------------------------------------------

const aRefinerLink = (c: PoolClient, user_id: string) =>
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

// An employee who holds the refiner order and the customer whose link it is, an
// owner, and a refiner order that owes money.
async function aRefinerWorld(c: PoolClient) {
  const me = await anEmployee(c)
  const owner = await anOwner(c)
  const customer = await aUser(c)
  await assignTo(c, 'auth.users', customer.id, me.id)
  const link = await aRefinerLink(c, customer.id)
  const purchase = await anOrder(c, await aUser(c), { direction: 'purchase' })
    .withLots(2, { confirmed: true })
    .withSpots()
    .withTotals({ total: 900 })
  await c.query(`UPDATE orders.orders SET spots_locked = true WHERE id = $1`, [purchase.id])
  const refiner = await aRefiningOrder(c, purchase, { direction: 'buy' })
  await assignTo(c, 'refining.orders', refiner.id, me.id)
  return { me, owner, link, refiner }
}
type RefinerWorld = Awaited<ReturnType<typeof aRefinerWorld>>

// The owner opens and sends a payout of the refiner order that names the link.
async function aRefinerPayoutRow(c: PoolClient, w: RefinerWorld, how: 'answered' | 'unanswered') {
  let id = ''
  await as(
    w.owner,
    async () => {
      const opened = await request(app)
        .post('/api/payments/payouts')
        .send({ refining_order_id: w.refiner.id, rail: 'ACH', bank_link_id: w.link.id })
      assert.equal(opened.status, 201, `opening answered ${opened.status}: ${opened.text}`)
      id = opened.body.id as string
      if (how === 'unanswered') fake.failNextTransfer(null)
      const sent = await request(app).post(`/api/payments/payouts/${id}/send`).send({})
      assert.equal(sent.status, 200, `sending answered ${sent.status}: ${sent.text}`)
    },
    'owner'
  )
  assert.equal((await rowOf(c, id)).state, 'Processing')
  return id
}

// The owner requests a charge of the refiner order from the link.
async function aRefinerChargeRow(c: PoolClient, w: RefinerWorld, how: 'answered' | 'unanswered') {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO payments.transfers (refining_order_id, amount, kind, rail, state)
     VALUES ($1, 500, 'charge', 'ACH', 'Due') RETURNING id`,
    [w.refiner.id],
    c
  )
  const id = rows[0]!.id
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
      if (how === 'unanswered') fake.failNextTransfer(null)
      const requested = await request(app)
        .post(`/api/payments/charges/${id}/request`)
        .send({ bank_link_id: w.link.id })
      assert.equal(
        requested.status,
        200,
        `requesting answered ${requested.status}: ${requested.text}`
      )
    },
    'owner'
  )
  assert.equal((await rowOf(c, id)).state, 'Processing')
  return id
}

const REFINER_KINDS = [
  { name: 'payout', path: '/api/payments/payouts', make: aRefinerPayoutRow },
  { name: 'charge', path: '/api/payments/charges', make: aRefinerChargeRow },
] as const

for (const kind of REFINER_KINDS) {
  const patch = (id: string, body: object) => request(app).patch(`${kind.path}/${id}`).send(body)

  test(`failing a ${kind.name} of a refiner order by hand that holds a bank link and has no answer is refused with 403 for staff who are not an owner, with a reason and a fresh session`, async () => {
    await inWorld(async (c) => {
      const w = await aRefinerWorld(c)
      const id = await kind.make(c, w, 'unanswered')
      assert.equal((await rowOf(c, id)).provider_ref, null)

      await as(
        { ...w.me, session_id: await freshSession(c) },
        async () => {
          const refused = await patch(id, {
            failure_reason: BY_HAND,
            override_reason: OVERRIDE_REASON,
          })
          assert.equal(refused.status, 403, `answered ${refused.status}: ${refused.text}`)
        },
        'employee'
      )

      const row = await rowOf(c, id)
      assert.equal(row.state, 'Processing')
      assert.equal(row.override_reason, null)
    })
  })

  test(`failing a ${kind.name} of a refiner order by hand that holds a bank link and has no answer is done by an owner with a reason and a fresh session`, async () => {
    await inWorld(async (c) => {
      const w = await aRefinerWorld(c)
      const id = await kind.make(c, w, 'unanswered')

      await as(
        { ...w.owner, session_id: await freshSession(c) },
        async () => {
          const done = await patch(id, {
            failure_reason: BY_HAND,
            override_reason: OVERRIDE_REASON,
          })
          assert.equal(done.status, 200, `answered ${done.status}: ${done.text}`)
          assert.equal(done.body.state, 'Failed')
        },
        'owner'
      )

      const row = await rowOf(c, id)
      assert.equal(row.state, 'Failed')
      assert.equal(row.failure_reason, BY_HAND)
      assert.equal(row.override_reason, OVERRIDE_REASON)
    })
  })

  test(`failing a ${kind.name} of a refiner order by hand that holds a provider reference needs no override, and staff who are not an owner may do it`, async () => {
    await inWorld(async (c) => {
      const w = await aRefinerWorld(c)
      const id = await kind.make(c, w, 'answered')
      assert.ok((await rowOf(c, id)).provider_ref, 'the row holds no provider reference')

      await as(
        { ...w.me, session_id: await staleSession(c) },
        async () => {
          const done = await patch(id, { failure_reason: BY_HAND })
          assert.equal(done.status, 200, `answered ${done.status}: ${done.text}`)
        },
        'employee'
      )

      assert.equal((await rowOf(c, id)).state, 'Failed')
    })
  })
}
