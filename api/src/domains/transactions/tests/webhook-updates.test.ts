import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import * as service from '#transactions/service.ts'
import * as webhook from '#transactions/webhook.ts'
import * as orderRead from '#orders/read.ts'
import * as sweeps from '#transactions/sweeps.ts'
import * as credit from '#transactions/credit/service.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser, anOrder } from '#shared/testing/builders/index.ts'
import query from '#shared/db/query.ts'
import type { ErrorReport } from '#shared/observability/report.ts'
import type { StripeIntentLike } from '#providers/stripe/stripe.ts'

const reported = vi.hoisted((): ErrorReport[] => [])

vi.mock('#shared/observability/report.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('#shared/observability/report.ts')>()
  return { ...real, reportError: (report: ErrorReport) => void reported.push(report) }
})

const READ = `SELECT i.status, i.amount_expected, st.settled_amount
                FROM payments.intents i
                JOIN payments.attempts a ON a.intent_id = i.id
                LEFT JOIN payments.settlements st ON st.attempt_id = a.id
               WHERE a.provider_ref = $1`

function worldReading(
  live: StripeIntentLike,
  over: Partial<typeof webhook.LIVE> = {}
): typeof webhook.LIVE {
  return {
    retrieve: async () => ({ id: 'unused' }),
    confirm: async () => {},
    retrieveIntent: async () => live,
    ...over,
  }
}

async function seedOrderIntent(
  c: PoolClient,
  order_id: string,
  provider_ref: string,
  cents: number
): Promise<void> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO payments.intents (user_id, type, status, amount_expected, order_id)
     VALUES ((SELECT user_id FROM orders.orders WHERE id = $1), 'sales_order_checkout',
             'requires_payment_method', $2, $1)
     RETURNING id`,
    [order_id, cents / 100],
    c
  )
  await query(
    `INSERT INTO payments.attempts (id, intent_id, provider, provider_ref, amount, status)
     VALUES ($1, $1, 'stripe', $2, $3, 'requires_payment_method')`,
    [rows[0]!.id, provider_ref, cents / 100],
    c
  )
}

async function seedChargeTransfer(c: PoolClient, order_id: string, cents: number): Promise<void> {
  await query(
    `INSERT INTO payments.transfers (order_id, amount, kind, rail, state)
     VALUES ($1, $2, 'charge', 'CARD', 'Due')`,
    [order_id, cents / 100],
    c
  )
}

const chargeStateOf = async (c: PoolClient, order_id: string) =>
  (
    await query<{ state: string }>(
      `SELECT state FROM payments.transfers WHERE order_id = $1 AND kind = 'charge'`,
      [order_id],
      c
    )
  ).rows[0]?.state

const ledgerTypeOf = async (c: PoolClient, order_id: string) =>
  (
    await query<{ type: string }>(
      `SELECT type FROM payments.ledger WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [order_id],
      c
    )
  ).rows[0]?.type

async function seedOwedSale(c: PoolClient, provider_ref: string, funds = 0) {
  const buyer = await aUser(c, { funds })
  const order = await anOrder(c, buyer, { direction: 'sale' })
    .withLots(1)
    .withTotals({ post_charges_amount: 100 })
  await seedOrderIntent(c, order.id, provider_ref, 10000)
  await seedChargeTransfer(c, order.id, 10000)
  return { buyer, order }
}

async function seedSettledIntent(c: PoolClient, provider_ref: string) {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO payments.intents (type, status, amount_expected)
     VALUES ('order', 'succeeded', 51.78) RETURNING id`,
    [],
    c
  )
  await query(
    `INSERT INTO payments.attempts (id, intent_id, provider, provider_ref, amount, status)
     VALUES ($1, $1, 'stripe', $2, 51.78, 'succeeded')`,
    [rows[0]!.id, provider_ref],
    c
  )
  await query(
    `INSERT INTO payments.settlements (id, attempt_id, settled_amount, provider, provider_ref, settled_at)
     VALUES ($1, $1, 51.78, 'stripe', $2, now())`,
    [rows[0]!.id, provider_ref],
    c
  )
}

test('a charge.* webhook updates nothing, because a charge is not an intent', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const id = `pi_test_charge_${Date.now()}`
      await seedSettledIntent(c, id)

      const charge = {
        id: `ch_test_${Date.now()}`,
        status: 'succeeded',
        amount: 5178,
      }
      const matched = await service.updateFromProvider(charge, c)
      assert.equal(matched, false, 'a charge id matched an intent')

      const { rows } = await query(READ, [id], c)
      assert.equal(rows.length, 1)
      assert.equal(rows[0].status, 'succeeded', 'unchanged')
      assert.equal(Number(rows[0].settled_amount), 51.78, 'unchanged')

      const { rows: byChargeId } = await query(READ, [charge.id], c)
      assert.equal(byChargeId.length, 0, 'no row is created for a charge id')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})

test('a webhook for an intent with no row writes nothing, and says so', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const before = await query(`SELECT count(*)::int AS n FROM payments.intents`, [], c)

      const matched = await service.updateFromProvider(
        {
          id: `pi_test_absent_${Date.now()}`,
          status: 'succeeded',
          amount: 11480,
          amount_received: 11480,
        },
        c
      )

      const after = await query(`SELECT count(*)::int AS n FROM payments.intents`, [], c)
      assert.equal(after.rows[0].n, before.rows[0].n, 'no row inserted - it is an UPDATE')

      assert.equal(matched, false, 'nothing reported that no row matched')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})

test('the service refuses a webhook that matches no intent without reading Stripe, so Stripe retries', async () => {
  await inPinnedTransaction(
    async () => {
      const event = {
        id: `pi_test_absent_${Date.now()}`,
        status: 'succeeded',
        amount: 11480,
        amount_received: 11480,
      }
      const asked: string[] = []
      await assert.rejects(
        () =>
          webhook.applyIntentEvent(
            event,
            undefined,
            worldReading(event, {
              retrieveIntent: async (ref: string) => {
                asked.push(ref)
                return event
              },
            })
          ),
        (err: unknown) => {
          const e = err as { statusCode?: number; kind?: string; message?: string; code?: string }
          assert.equal(e.statusCode, undefined, 'a fault must not carry a deliberate status')
          assert.equal(e.kind, undefined, 'a fault is not a domain refusal')
          assert.match(String(e.message), /no payment intent row/)
          return true
        }
      )
      assert.deepEqual(asked, [], 'Stripe was read for an intent the API holds no row for')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})

test('an event refused for want of a row reads Stripe and stores its state when it is sent again after the row exists', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const id = `pi_test_late_row_${Date.now()}`
      const event = { id, status: 'processing', amount: 5178, amount_received: 0 }
      const asked: string[] = []
      const world = worldReading(event, {
        retrieveIntent: async (ref: string) => {
          asked.push(ref)
          return event
        },
      })

      await assert.rejects(
        () => webhook.applyIntentEvent(event, undefined, world),
        /no payment intent row/
      )
      assert.deepEqual(asked, [], 'Stripe was read before the row existed')

      const { rows } = await query<{ id: string }>(
        `INSERT INTO payments.intents (type, status, amount_expected)
         VALUES ('order', 'requires_payment_method', 51.78) RETURNING id`,
        [],
        c
      )
      await query(
        `INSERT INTO payments.attempts (id, intent_id, provider, provider_ref, amount, status)
         VALUES ($1, $1, 'stripe', $2, 51.78, 'requires_payment_method')`,
        [rows[0]!.id, id],
        c
      )
      await webhook.applyIntentEvent(event, undefined, world)

      assert.deepEqual(asked, [id], 'Stripe was not read once the row existed')
      assert.equal((await query(READ, [id], c)).rows[0].status, 'processing')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})

test('the service accepts a webhook that matches an intent', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const id = `pi_test_matched_${Date.now()}`
      await seedSettledIntent(c, id)

      const event = { id, status: 'succeeded', amount: 11480, amount_received: 11480 }
      await webhook.applyIntentEvent(event, undefined, worldReading(event))

      const { rows } = await query(READ, [id], c)
      assert.equal(Number(rows[0].amount_expected), 114.8, 'the update did not land')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})

test('a late payment_failed event leaves a settled intent settled, because the stored state is the live state', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const id = `pi_test_order_${Date.now()}`
      await seedSettledIntent(c, id)

      const live = { id, status: 'succeeded', amount: 5178, amount_received: 5178 }
      const asked: string[] = []
      await webhook.applyIntentEvent(
        { id, status: 'requires_payment_method', amount: 5178, amount_received: 0 },
        undefined,
        worldReading(live, {
          retrieveIntent: async (ref: string) => {
            asked.push(ref)
            return live
          },
        })
      )

      assert.deepEqual(asked, [id], 'the intent was not read back from Stripe')
      const { rows } = await query(READ, [id], c)
      assert.equal(rows[0].status, 'succeeded', 'the event overwrote the state Stripe holds')
      assert.equal(Number(rows[0].settled_amount), 51.78, 'the settlement is a durable fact')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})

test('a settled event for a cancelled order is reported and sends no confirmation, and the payment lands refundable', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const buyer = await aUser(c)
      const order = await anOrder(c, buyer, { direction: 'sale' })
        .withLots(1)
        .withTotals({ post_charges_amount: 100 })
      const id = `pi_test_cancelled_${Date.now()}`
      await seedOrderIntent(c, order.id, id, 10000)
      await query(`UPDATE orders.orders SET cancelled_at = now() WHERE id = $1`, [order.id], c)

      const live = { id, status: 'succeeded', amount: 10000, amount_received: 10000 }
      let sends = 0
      reported.length = 0
      await webhook.applyIntentEvent(
        live,
        undefined,
        worldReading(live, { confirm: async () => void (sends += 1) })
      )

      assert.equal(sends, 0, 'the order placed email went out for a cancelled order')
      assert.equal(reported.length, 1, 'the cancelled order was not reported')
      assert.ok(
        JSON.stringify(reported[0]).includes(order.id),
        'the report does not name the cancelled order'
      )
      const after = await orderRead.view(order.id, c)
      assert.equal(after!.payment.received, 100)
      assert.equal(after!.payment.refundable, 100, 'the settled payment did not land refundable')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})

test('a failed live read rejects the event and writes nothing, so Stripe sends it again', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const id = `pi_test_unread_${Date.now()}`
      await seedSettledIntent(c, id)
      const before = (await query(READ, [id], c)).rows

      await assert.rejects(
        () =>
          webhook.applyIntentEvent(
            { id, status: 'requires_payment_method', amount: 9999, amount_received: 0 },
            undefined,
            worldReading(
              { id },
              {
                retrieveIntent: async () => {
                  throw new Error('stripe is unreachable')
                },
              }
            )
          ),
        /stripe is unreachable/
      )

      assert.deepEqual((await query(READ, [id], c)).rows, before, 'the stored row changed')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})

test('an event that says processing writes and settles what Stripe holds, which is succeeded', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const id = `pi_test_says_processing_${Date.now()}`
      const { order } = await seedOwedSale(c, id)

      const event = { id, status: 'processing', amount: 10000, amount_received: 0 }
      const live = { id, status: 'succeeded', amount: 10000, amount_received: 10000 }
      let sends = 0
      reported.length = 0
      await webhook.applyIntentEvent(
        event,
        undefined,
        worldReading(live, { confirm: async () => void (sends += 1) })
      )

      const row = (await query(READ, [id], c)).rows[0]
      assert.equal(row.status, 'succeeded')
      assert.equal(Number(row.settled_amount), 100, 'the settlement was not written')
      assert.equal(await chargeStateOf(c, order.id), 'Received', 'the order did not settle')
      assert.equal(sends, 1, 'the confirmation did not run exactly once')
      assert.deepEqual(reported, [], 'a settled order was reported')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})

test('an event that says succeeded settles nothing and sends no confirmation while Stripe holds processing', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const id = `pi_test_says_succeeded_${Date.now()}`
      const { order } = await seedOwedSale(c, id)

      const event = { id, status: 'succeeded', amount: 10000, amount_received: 10000 }
      const live = { id, status: 'processing', amount: 10000, amount_received: 0 }
      let sends = 0
      await webhook.applyIntentEvent(
        event,
        undefined,
        worldReading(live, { confirm: async () => void (sends += 1) })
      )

      const row = (await query(READ, [id], c)).rows[0]
      assert.equal(row.status, 'processing', 'the event overwrote the state Stripe holds')
      assert.equal(
        row.settled_amount,
        null,
        'a settlement was written for a payment that is processing'
      )
      assert.equal((await orderRead.view(order.id, c))!.payment.received, 0)
      assert.equal(await chargeStateOf(c, order.id), 'Due', 'the order settled')
      assert.equal(sends, 0, 'the confirmation ran for a payment that is processing')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})

test('an event that settled less than the order owes is stored, reported once, and settles nothing', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const id = `pi_test_short_${Date.now()}`
      const { buyer, order } = await seedOwedSale(c, id, 1000)
      await credit.reserve(buyer.id, 5, order.id, c)

      const live = { id, status: 'succeeded', amount: 10000, amount_received: 4200 }
      let sends = 0
      reported.length = 0
      await webhook.applyIntentEvent(
        live,
        undefined,
        worldReading(live, { confirm: async () => void (sends += 1) })
      )

      assert.equal((await query(READ, [id], c)).rows[0].status, 'succeeded')
      assert.equal(reported.length, 1, 'the short payment was not reported exactly once')
      assert.equal(reported[0]?.extra?.order_id, order.id, 'the report does not name the order')
      assert.equal(await chargeStateOf(c, order.id), 'Due', 'the order settled')
      assert.equal(await ledgerTypeOf(c, order.id), 'Reserve', 'the credit reserve was resolved')
      assert.equal(sends, 0, 'the order placed email was confirmed for a short payment')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})

test('a late settlement of a cancelled order receives the charge transfer, keeps the released reserve and sends no confirmation', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const id = `pi_test_late_settlement_${Date.now()}`
      const { buyer, order } = await seedOwedSale(c, id, 1000)
      await credit.reserve(buyer.id, 50, order.id, c)
      await sweeps.cancelPendingSale(order.id, c)
      assert.equal(await ledgerTypeOf(c, order.id), 'Released')

      const live = { id, status: 'succeeded', amount: 10000, amount_received: 10000 }
      let sends = 0
      await webhook.applyIntentEvent(
        live,
        undefined,
        worldReading(live, { confirm: async () => void (sends += 1) })
      )

      assert.equal(await chargeStateOf(c, order.id), 'Received')
      assert.equal(await ledgerTypeOf(c, order.id), 'Released', 'the released reserve was resolved')
      assert.equal(sends, 0, 'the order placed email went out for a cancelled order')
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})
