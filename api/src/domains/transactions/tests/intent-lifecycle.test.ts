import { test, afterAll, afterEach, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { withCassette } from '#shared/testing/cassettes.ts'
import { aUser, aCart, aProduct, anOrder } from '#shared/testing/builders/index.ts'
import { anUnknownId } from '#shared/testing/builders/ids.ts'
import * as stripe from '#providers/stripe/stripe.ts'
import stripeClient from '#providers/stripe/stripe-client.ts'
import * as credit from '#transactions/credit/service.ts'
import * as emailService from '#documents/emails/service.ts'
import { mailOf } from '#shared/testing/order-mail.ts'
import * as service from '#transactions/service.ts'
import * as webhook from '#transactions/webhook.ts'

afterAll(async () => {
  await pool.end()
})

afterEach(() => {
  vi.restoreAllMocks()
})

const METADATA = {
  type: 'sales_order_checkout',
  user_id: 'cassette-user',
  session_id: 'cassette-session',
}

async function seedOpenIntent(
  c: PoolClient,
  session_id: string,
  user_id: string,
  provider_ref: string
): Promise<void> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO payments.intents (session_id, type, status, amount_expected, user_id)
     VALUES ($1, 'sales_order_checkout', 'requires_payment_method', 42, $2) RETURNING id`,
    [session_id, user_id],
    c
  )
  await query(
    `INSERT INTO payments.attempts (id, intent_id, provider, provider_ref, amount, status)
     VALUES ($1, $1, 'stripe', $2, 42, 'requires_payment_method')`,
    [rows[0]!.id, provider_ref],
    c
  )
}

test('retrievePaymentIntent creates a fresh intent when nothing is reusable', async () => {
  await inPinnedTransaction(
    async (c) => {
      const customer = await aUser(c)
      await c.query(`UPDATE auth.users SET "stripeCustomerId" = $1 WHERE id = $2`, [
        'cus_cassette_retrieve',
        customer.id,
      ])

      const caller = { session_id: anUnknownId(), user_id: customer.id }
      const intent = await withCassette('stripe/create-payment-intent.json', () =>
        service.retrievePaymentIntent(caller, 'sales_order_checkout', undefined)
      )

      assert.ok(intent.id.startsWith('pi_'), `unexpected intent id ${intent.id}`)
      assert.ok(intent.client_secret, 'no client_secret came back for the frontend to confirm with')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('updatePaymentIntent self-heals when Stripe reports the local intent went stale', async () => {
  await inPinnedTransaction(
    async (c) => {
      const customer = await aUser(c)
      await c.query(`UPDATE auth.users SET "stripeCustomerId" = $1 WHERE id = $2`, [
        'cus_cassette_self_heal',
        customer.id,
      ])
      const product = await aProduct(c)
      await aCart(c, customer, { direction: 'sale' }).withBullion(product, 1)

      const session_id = anUnknownId()
      await seedOpenIntent(c, session_id, customer.id, 'pi_cassette_stale_intent')

      const caller = { session_id, user_id: customer.id }
      const result = await withCassette('stripe/self-heal-stale-intent.json', () =>
        service.updatePaymentIntent(caller, { type: 'sales_order_checkout' })
      )

      assert.ok(result.id.startsWith('pi_'), `unexpected intent id ${result.id}`)
      assert.notEqual(
        result.id,
        'pi_cassette_stale_intent',
        'a stale, resolved intent should have been replaced rather than reused'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('cancelPaymentIntent cancels through Stripe and is readable afterwards', async () => {
  await inPinnedTransaction(
    async () => {
      const canceled = await withCassette('stripe/cancel-intent.json', async () => {
        const created = await stripe.createIntent({
          amount: 4200,
          metadata: METADATA,
          idempotencyKey: 'cassette:cancel-intent:v1',
        })
        return await service.cancelPaymentIntent(created.id)
      })

      assert.equal(canceled.status, 'canceled')
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

const ORDER_LOCKS = [LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS, LOCKS.FULFILLMENTS]

async function aSaleWithIntent(c: PoolClient, provider_ref: string | null) {
  const buyer = await aUser(c)
  const order = await anOrder(c, buyer, { direction: 'sale' }).withLots(1)
  const { rows } = await query<{ id: string }>(
    `INSERT INTO payments.intents (user_id, type, status, amount_expected, order_id)
     VALUES ($1, 'sales_order_checkout', 'processing', 42, $2) RETURNING id`,
    [buyer.id, order.id],
    c
  )
  if (provider_ref) {
    await query(
      `INSERT INTO payments.attempts (id, intent_id, provider, provider_ref, amount, status)
       VALUES ($1, $1, 'stripe', $2, 42, 'processing')`,
      [rows[0]!.id, provider_ref],
      c
    )
  }
  return order
}

test('reconcileIntentFor gives the intent Stripe holds for the order, whatever status its stored row says', async () => {
  await inPinnedTransaction(
    async (c) => {
      const order = await aSaleWithIntent(c, 'pi_cassette_live_read')

      const live = await withCassette('stripe/live-intent-read.json', () =>
        service.reconcileIntentFor(order.id)
      )

      assert.ok(live, 'no live intent came back for an order that has one')
      assert.equal(live.id, 'pi_cassette_live_read')
      assert.equal(live.status, 'succeeded', 'the stored status was given in place of the live one')
      assert.equal(live.amount_received, 4200)
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('reconcileIntentFor gives null for an order with no intent, and reads nothing from Stripe', async () => {
  await inPinnedTransaction(
    async (c) => {
      const buyer = await aUser(c)
      const order = await anOrder(c, buyer, { direction: 'sale' }).withLots(1)

      const live = await withCassette('stripe/live-intent-none.json', () =>
        service.reconcileIntentFor(order.id)
      )

      assert.equal(live, null)
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('reconcileIntentFor gives null for an order whose intent has no provider reference, and reads nothing from Stripe', async () => {
  await inPinnedTransaction(
    async (c) => {
      const order = await aSaleWithIntent(c, null)

      const live = await withCassette('stripe/live-intent-none.json', () =>
        service.reconcileIntentFor(order.id)
      )

      assert.equal(live, null)
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

async function aSaleWithOpenIntent(
  c: PoolClient,
  provider_ref: string,
  { dollars = 40, owed = null }: { dollars?: number; owed?: number | null } = {}
) {
  const buyer = await aUser(c, { funds: 1000 })
  const plan = anOrder(c, buyer, { direction: 'sale' }).withLots(1)
  const order = await (owed === null ? plan : plan.withTotals({ post_charges_amount: owed }))
  const { rows } = await query<{ id: string }>(
    `INSERT INTO payments.intents (user_id, type, status, amount_expected, order_id)
     VALUES ($1, 'sales_order_checkout', 'requires_payment_method', $2, $3) RETURNING id`,
    [buyer.id, dollars, order.id],
    c
  )
  await query(
    `INSERT INTO payments.attempts (id, intent_id, provider, provider_ref, amount, status)
     VALUES ($1, $1, 'stripe', $2, $3, 'requires_payment_method')`,
    [rows[0]!.id, provider_ref, dollars],
    c
  )
  return { buyer, order }
}

const storedOf = async (c: PoolClient, provider_ref: string) =>
  (
    await query<{
      status: string
      attempt: string
      dollars: number
      attempt_dollars: number
      settlements: number
    }>(
      `SELECT i.status, a.status AS attempt, i.amount_expected::float AS dollars,
              a.amount::float AS attempt_dollars,
              (SELECT count(*)::int FROM payments.settlements st WHERE st.attempt_id = a.id)
                AS settlements
         FROM payments.intents i
         JOIN payments.attempts a ON a.intent_id = i.id
        WHERE a.provider_ref = $1`,
      [provider_ref],
      c
    )
  ).rows[0]

test('reconcileIntentFor reads nothing from Stripe for an order with no intent row, or a row with no provider reference', async () => {
  await inPinnedTransaction(
    async (c) => {
      const buyer = await aUser(c)
      const bare = await anOrder(c, buyer, { direction: 'sale' }).withLots(1)
      const unreferenced = await aSaleWithIntent(c, null)
      const reads = vi.spyOn(stripeClient.paymentIntents, 'retrieve')

      const results = await withCassette('stripe/live-intent-none.json', async () => [
        await service.reconcileIntentFor(bare.id),
        await service.reconcileIntentFor(unreferenced.id),
      ])

      assert.deepEqual(results, [null, null])
      assert.equal(reads.mock.calls.length, 0, 'Stripe was read for an order with nothing to read')
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('reconcileIntentFor stores the state Stripe holds on the row, and gives the live intent back', async () => {
  await inPinnedTransaction(
    async (c) => {
      const ref = 'pi_cassette_live_event'
      const { order } = await aSaleWithOpenIntent(c, ref, { dollars: 40 })
      assert.deepEqual(await storedOf(c, ref), {
        status: 'requires_payment_method',
        attempt: 'requires_payment_method',
        dollars: 40,
        attempt_dollars: 40,
        settlements: 0,
      })
      const reads = vi.spyOn(stripeClient.paymentIntents, 'retrieve')

      const live = await withCassette('stripe/live-intent-event.json', () =>
        service.reconcileIntentFor(order.id)
      )

      assert.equal(live?.id, ref)
      assert.equal(
        live?.status,
        'processing',
        'the stored status was given in place of the live one'
      )
      assert.equal(reads.mock.calls.length, 1, 'the live intent was not read once')
      assert.deepEqual(
        await storedOf(c, ref),
        {
          status: 'processing',
          attempt: 'processing',
          dollars: 42,
          attempt_dollars: 42,
          settlements: 0,
        },
        'the row did not take the live state and amount'
      )
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('reconcileIntentFor settles a sale that a live succeeded payment covers, and a second call settles nothing more', async () => {
  await inPinnedTransaction(
    async (c) => {
      const ref = 'pi_cassette_live_read'
      const { buyer, order } = await aSaleWithOpenIntent(c, ref, { dollars: 40, owed: 42 })
      await query(
        `INSERT INTO payments.transfers (order_id, amount, kind, rail, state)
         VALUES ($1, 42, 'charge', 'CARD', 'Due')`,
        [order.id],
        c
      )
      await credit.reserve(buyer.id, 5, order.id, c)
      const facts = async () =>
        (
          await query<{ state: string; events: number; ledger: string; ledger_rows: number }>(
            `SELECT t.state,
                    (SELECT count(*)::int FROM payments.transfer_events e WHERE e.transfer_id = t.id)
                      AS events,
                    (SELECT type FROM payments.ledger WHERE order_id = $1
                      ORDER BY created_at DESC LIMIT 1) AS ledger,
                    (SELECT count(*)::int FROM payments.ledger WHERE order_id = $1) AS ledger_rows
               FROM payments.transfers t WHERE t.order_id = $1 AND t.kind = 'charge'`,
            [order.id],
            c
          )
        ).rows[0]
      assert.deepEqual(await facts(), {
        state: 'Due',
        events: 0,
        ledger: 'Reserve',
        ledger_rows: 1,
      })

      const first = await withCassette('stripe/live-intent-read.json', () =>
        service.reconcileIntentFor(order.id)
      )

      assert.equal(first?.status, 'succeeded')
      assert.deepEqual(
        await mailOf(c, order.id, buyer.email),
        { recorded: 0, delivered: 0 },
        'the door sent or recorded an order placed email'
      )
      const settled = await facts()
      assert.equal(settled?.state, 'Received', 'the charge was not received')
      assert.equal(settled?.events, 1, 'the receipt was not recorded exactly once')
      assert.equal(settled?.ledger, 'Debit', 'the credit reserve was not settled')
      assert.deepEqual(await storedOf(c, ref), {
        status: 'succeeded',
        attempt: 'succeeded',
        dollars: 42,
        attempt_dollars: 42,
        settlements: 1,
      })

      const second = await withCassette('stripe/live-intent-read.json', () =>
        service.reconcileIntentFor(order.id)
      )

      assert.equal(second?.status, 'succeeded')
      assert.deepEqual(await facts(), settled, 'the second call settled the sale again')
      assert.equal((await storedOf(c, ref))?.settlements, 1)
      assert.deepEqual(await mailOf(c, order.id, buyer.email), { recorded: 0, delivered: 0 })

      let confirmed = 0
      await webhook.applyIntentEvent(first!, undefined, {
        retrieve: async () => ({ id: 'unused' }),
        confirm: async () => void (confirmed += 1),
        retrieveIntent: async () => first!,
      })
      assert.equal(confirmed, 1, 'the event that follows the door did not confirm the order once')
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('the order placed email service records a sale mail and hands it to the mail transport, which the door tests count', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { buyer, order } = await aSaleWithOpenIntent(c, 'pi_cassette_mail_probe')
      assert.deepEqual(await mailOf(c, order.id, buyer.email), { recorded: 0, delivered: 0 })

      await emailService.sendOrderPlacedConfirmation(order.id, undefined, c)

      assert.deepEqual(await mailOf(c, order.id, buyer.email), { recorded: 1, delivered: 1 })
      assert.equal(
        (
          await query<{ kind: string }>(
            `SELECT kind FROM media.emails WHERE order_id = $1`,
            [order.id],
            c
          )
        ).rows[0]?.kind,
        'sales_order_created'
      )
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('cancelIntentByRef stores canceled and keeps the amounts when Stripe answers that the intent is cancelled already', async () => {
  await inPinnedTransaction(
    async (c) => {
      const ref = 'pi_cassette_cancel_already'
      const customer = await aUser(c)
      await seedOpenIntent(c, anUnknownId(), customer.id, ref)
      const before = {
        status: 'requires_payment_method',
        attempt: 'requires_payment_method',
        dollars: 42,
        attempt_dollars: 42,
        settlements: 0,
      }
      assert.deepEqual(await storedOf(c, ref), before)

      await withCassette('stripe/cancel-intent-already-canceled.json', () =>
        service.cancelIntentByRef(ref)
      )

      assert.deepEqual(
        await storedOf(c, ref),
        { ...before, status: 'canceled', attempt: 'canceled' },
        'the row did not take canceled with its amounts unchanged'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('cancelIntentByRef writes the amount of the object Stripe returned from the cancel', async () => {
  await inPinnedTransaction(
    async (c) => {
      const ref = 'pi_cassette_cancel_amount'
      const customer = await aUser(c)
      await seedOpenIntent(c, anUnknownId(), customer.id, ref)

      await withCassette('stripe/cancel-intent-returns-amount.json', () =>
        service.cancelIntentByRef(ref)
      )

      assert.deepEqual(await storedOf(c, ref), {
        status: 'canceled',
        attempt: 'canceled',
        dollars: 43,
        attempt_dollars: 43,
        settlements: 0,
      })
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

async function aPurchaseWithIntent(c: PoolClient, provider_ref: string) {
  const seller = await aUser(c)
  const order = await anOrder(c, seller, { direction: 'purchase' })
    .withLots(1)
    .withTotals({ post_charges_amount: 42 })
  const { rows } = await query<{ id: string }>(
    `INSERT INTO payments.intents (user_id, type, status, amount_expected, order_id)
     VALUES ($1, 'order', 'requires_payment_method', 40, $2) RETURNING id`,
    [seller.id, order.id],
    c
  )
  await query(
    `INSERT INTO payments.attempts (id, intent_id, provider, provider_ref, amount, status)
     VALUES ($1, $1, 'stripe', $2, 40, 'requires_payment_method')`,
    [rows[0]!.id, provider_ref],
    c
  )
  await query(
    `INSERT INTO payments.transfers (order_id, amount, kind, rail, state)
     VALUES ($1, 42, 'charge', 'CARD', 'Due')`,
    [order.id],
    c
  )
  return order
}

const chargeOf = async (c: PoolClient, order_id: string) =>
  (
    await query<{ state: string; events: number }>(
      `SELECT t.state,
              (SELECT count(*)::int FROM payments.transfer_events e WHERE e.transfer_id = t.id)
                AS events
         FROM payments.transfers t WHERE t.order_id = $1 AND t.kind = 'charge'`,
      [order_id],
      c
    )
  ).rows[0]

const movesOf = async (c: PoolClient, order_id: string) =>
  (
    await query<{ settlements: number; events: number; ledger_rows: number }>(
      `SELECT (SELECT count(*)::int FROM payments.settlements st
                 JOIN payments.attempts a ON a.id = st.attempt_id
                 JOIN payments.intents i ON i.id = a.intent_id
                WHERE i.order_id = $1) AS settlements,
              (SELECT count(*)::int FROM payments.transfer_events e
                 JOIN payments.transfers t ON t.id = e.transfer_id
                WHERE t.order_id = $1) AS events,
              (SELECT count(*)::int FROM payments.ledger WHERE order_id = $1) AS ledger_rows`,
      [order_id],
      c
    )
  ).rows[0]

test('a live succeeded payment for the intent of a purchase order is stored and settles nothing, through the event and through the door', async () => {
  await inPinnedTransaction(
    async (c) => {
      const eventRef = `pi_test_purchase_event_${Date.now()}`
      const byEvent = await aPurchaseWithIntent(c, eventRef)
      const byDoor = await aPurchaseWithIntent(c, 'pi_cassette_live_read')
      for (const order of [byEvent, byDoor]) {
        assert.deepEqual(await chargeOf(c, order.id), { state: 'Due', events: 0 })
      }

      let confirmed = 0
      const live = { id: eventRef, status: 'succeeded', amount: 4200, amount_received: 4200 }
      await webhook.applyIntentEvent(live, undefined, {
        retrieve: async () => ({ id: 'unused' }),
        confirm: async () => void (confirmed += 1),
        retrieveIntent: async () => live,
      })
      await withCassette('stripe/live-intent-read.json', () =>
        service.reconcileIntentFor(byDoor.id)
      )

      for (const [order, ref] of [
        [byEvent, eventRef],
        [byDoor, 'pi_cassette_live_read'],
      ] as const) {
        assert.equal((await storedOf(c, ref))?.status, 'succeeded', 'the live state was not stored')
        assert.deepEqual(
          await chargeOf(c, order.id),
          { state: 'Due', events: 0 },
          'a purchase order took a card charge'
        )
      }
      assert.equal(confirmed, 0, 'the order placed email was confirmed for a purchase order')
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('the door after the webhook event adds no settlement, no transfer event, no ledger move and no email', async () => {
  await inPinnedTransaction(
    async (c) => {
      const ref = 'pi_cassette_live_read'
      const { buyer, order } = await aSaleWithOpenIntent(c, ref, { dollars: 40, owed: 42 })
      await query(
        `INSERT INTO payments.transfers (order_id, amount, kind, rail, state)
         VALUES ($1, 42, 'charge', 'CARD', 'Due')`,
        [order.id],
        c
      )
      await credit.reserve(buyer.id, 5, order.id, c)

      const live = { id: ref, status: 'succeeded', amount: 4200, amount_received: 4200 }
      await webhook.applyIntentEvent(live, undefined, {
        retrieve: async () => ({ id: 'unused' }),
        confirm: async (order_id: string) =>
          emailService.sendOrderPlacedConfirmation(order_id, undefined, c),
        retrieveIntent: async () => live,
      })
      const afterEvent = await movesOf(c, order.id)
      assert.equal(afterEvent?.settlements, 1, 'the event did not record the settlement')
      assert.equal(afterEvent?.events, 1, 'the event did not record the receipt')
      assert.ok(afterEvent!.ledger_rows > 0, 'the event did not settle the credit reserve')
      assert.deepEqual(await mailOf(c, order.id, buyer.email), { recorded: 1, delivered: 1 })

      await withCassette('stripe/live-intent-read.json', () => service.reconcileIntentFor(order.id))

      assert.deepEqual(await movesOf(c, order.id), afterEvent, 'the door moved settled money again')
      assert.deepEqual(
        await mailOf(c, order.id, buyer.email),
        { recorded: 1, delivered: 1 },
        'the door sent or recorded a further email'
      )
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('cancelIntentByRef stores canceled and keeps the amounts when Stripe answers that it holds no such intent', async () => {
  await inPinnedTransaction(
    async (c) => {
      const ref = 'pi_cassette_no_such_intent'
      const customer = await aUser(c)
      await seedOpenIntent(c, anUnknownId(), customer.id, ref)
      const before = await storedOf(c, ref)
      assert.deepEqual(before, {
        status: 'requires_payment_method',
        attempt: 'requires_payment_method',
        dollars: 42,
        attempt_dollars: 42,
        settlements: 0,
      })

      await withCassette('stripe/cancel-unknown-intent.json', () => service.cancelIntentByRef(ref))

      assert.deepEqual(
        await storedOf(c, ref),
        { ...before, status: 'canceled', attempt: 'canceled' },
        'the row did not take canceled with its amounts unchanged'
      )
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})

test('applyIntentEvent with no world reads the provider and stores the state Stripe holds, not the event state', async () => {
  await inPinnedTransaction(
    async (c) => {
      const ref = 'pi_cassette_live_event'
      const { rows } = await query<{ id: string }>(
        `INSERT INTO payments.intents (type, status, amount_expected)
         VALUES ('order', 'requires_payment_method', 42) RETURNING id`,
        [],
        c
      )
      await query(
        `INSERT INTO payments.attempts (id, intent_id, provider, provider_ref, amount, status)
         VALUES ($1, $1, 'stripe', $2, 42, 'requires_payment_method')`,
        [rows[0]!.id, ref],
        c
      )

      await withCassette('stripe/live-intent-event.json', () =>
        webhook.applyIntentEvent({
          id: ref,
          status: 'requires_payment_method',
          amount: 4200,
          amount_received: 0,
        })
      )

      const stored = await query<{ status: string; attempt: string }>(
        `SELECT i.status, a.status AS attempt FROM payments.intents i
           JOIN payments.attempts a ON a.intent_id = i.id WHERE i.id = $1`,
        [rows[0]!.id],
        c
      )
      assert.equal(stored.rows[0]?.status, 'processing', 'the event state was stored')
      assert.equal(stored.rows[0]?.attempt, 'processing', 'the attempt kept the event state')
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})
