import { test, afterAll } from 'vitest'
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
import * as service from '#transactions/service.ts'
import * as webhook from '#transactions/webhook.ts'

afterAll(async () => {
  await pool.end()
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

test('liveIntentFor gives the intent Stripe holds for the order, whatever status its stored row says', async () => {
  await inPinnedTransaction(
    async (c) => {
      const order = await aSaleWithIntent(c, 'pi_cassette_live_read')

      const live = await withCassette('stripe/live-intent-read.json', () =>
        service.liveIntentFor(order.id)
      )

      assert.ok(live, 'no live intent came back for an order that has one')
      assert.equal(live.id, 'pi_cassette_live_read')
      assert.equal(live.status, 'succeeded', 'the stored status was given in place of the live one')
      assert.equal(live.amount_received, 4200)
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('liveIntentFor gives null for an order with no intent, and reads nothing from Stripe', async () => {
  await inPinnedTransaction(
    async (c) => {
      const buyer = await aUser(c)
      const order = await anOrder(c, buyer, { direction: 'sale' }).withLots(1)

      const live = await withCassette('stripe/live-intent-none.json', () =>
        service.liveIntentFor(order.id)
      )

      assert.equal(live, null)
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
  )
})

test('liveIntentFor gives null for an order whose intent has no provider reference, and reads nothing from Stripe', async () => {
  await inPinnedTransaction(
    async (c) => {
      const order = await aSaleWithIntent(c, null)

      const live = await withCassette('stripe/live-intent-none.json', () =>
        service.liveIntentFor(order.id)
      )

      assert.equal(live, null)
    },
    { actor: TEST_ACTOR.id, lock: ORDER_LOCKS }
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
