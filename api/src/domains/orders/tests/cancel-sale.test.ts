import { test, afterAll, afterEach, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import Stripe from 'stripe'
import pool from '#pool'
import { mockSessions, restoreSessions, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { anUnknownId, aUser, anOrder, aShipment } from '#shared/testing/builders/index.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { withCassette } from '#shared/testing/cassettes.ts'
import stripeClient from '#providers/stripe/stripe-client.ts'
import * as intents from '#db/payments/intents/repo.ts'
import { mailOf } from '#shared/testing/order-mail.ts'
import * as paymentsService from '#transactions/service.ts'
import * as credit from '#transactions/credit/service.ts'
import { statusOfDomainError } from '#shared/errors.ts'
import * as orders from '#orders/service.ts'
import * as orderRead from '#orders/read.ts'
import type { StripeIntentLike } from '#providers/stripe/stripe.ts'
import type { ErrorReport } from '#shared/observability/report.ts'

const reported = vi.hoisted((): ErrorReport[] => [])

vi.mock('#shared/observability/report.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('#shared/observability/report.ts')>()
  return { ...real, reportError: (report: ErrorReport) => void reported.push(report) }
})

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

afterEach(() => {
  vi.restoreAllMocks()
})

const opts = {
  actor: TEST_ACTOR.id,
  lock: [LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS, LOCKS.FULFILLMENTS],
}
const REASON = 'customer changed their mind'

const aLabelledSale = async (c: PoolClient, funds = 0) => {
  const buyer = await aUser(c, { funds })
  const order = await anOrder(c, buyer, { direction: 'sale' }).withLots(1)
  const shipment = await aShipment(c, order)
  return { buyer, order, shipment }
}

const pay = async (c: PoolClient, buyer: { id: string }, order_id: string) => {
  const ref = `pi_${anUnknownId().slice(0, 24)}`
  const intent = { id: ref, status: 'succeeded', amount: 10000, amount_received: 10000 }
  await paymentsService.recordIntent(
    intent,
    { session_id: anUnknownId(), user_id: buyer.id },
    'sales_order_checkout',
    undefined,
    c
  )
  await paymentsService.attachOrder(ref, order_id, c)
  await paymentsService.updateFromProvider(intent, c)
}

const cancelledAtOf = async (c: PoolClient, order_id: string) =>
  (await c.query(`SELECT cancelled_at FROM orders.orders WHERE id = $1`, [order_id])).rows[0]
    .cancelled_at

const ledgerTypeOf = async (c: PoolClient, order_id: string) =>
  (
    await c.query(
      `SELECT type FROM payments.ledger WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [order_id]
    )
  ).rows[0]?.type

const stripeRefusal = () =>
  new Stripe.errors.StripeInvalidRequestError({
    type: 'invalid_request_error',
    code: 'payment_intent_unexpected_state',
    message: 'This PaymentIntent could not be canceled because it has a status of processing.',
  })

const OPEN: StripeIntentLike = { id: 'pi_open', status: 'requires_payment_method' }

const world = (
  c: PoolClient,
  order_id: string,
  over: { live?: StripeIntentLike | null; refusal?: Error; onCancel?: () => Promise<void> } = {}
) => {
  const live = over.live === undefined ? OPEN : over.live
  const seen: string[] = []
  const reads: string[] = []
  const cancels: string[] = []
  const w: typeof orders.SALE_CANCEL_WORLD = {
    reconcileIntentFor: async (id: string) => {
      reads.push(id)
      return live
    },
    cancelIntent: async (ref: string) => {
      cancels.push(ref)
      assert.deepEqual(reads, [order_id], 'the intent was cancelled before its live state was read')
      assert.equal(
        await cancelledAtOf(c, order_id),
        null,
        'the sale was cancelled before Stripe cancelled the intent'
      )
      if (over.refusal) throw over.refusal
      await over.onCancel?.()
      seen.push(`intent:${ref}`)
    },
    voidLabel: async (shipment_id: string) => {
      assert.ok(
        await cancelledAtOf(c, order_id),
        'the label was voided before the cancel committed'
      )
      seen.push(`void:${shipment_id}`)
      return undefined
    },
  }
  return { seen, reads, cancels, world: w }
}

test('an unpaid sale reads its live intent, has Stripe cancel it, then cancels, stores the reason and voids the label', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { order, shipment } = await aLabelledSale(c)
      const before = await orderRead.view(order.id)
      assert.ok(
        before!.actions.some((a) => a.name === 'cancel'),
        'cancel was not offered'
      )

      const { seen, reads, cancels, world: w } = world(c, order.id)
      const view = await orders.cancelSale(order.id, { reason: REASON }, w)
      assert.ok(view.order.cancelled_at)
      assert.deepEqual(reads, [order.id])
      assert.deepEqual(cancels, ['pi_open'])
      assert.deepEqual(seen, ['intent:pi_open', `void:${shipment.id}`])
      const reasons = await c.query(
        `SELECT action, reason FROM orders.action_reasons WHERE order_id = $1`,
        [order.id]
      )
      assert.deepEqual(reasons.rows, [{ action: 'cancel', reason: REASON }])
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('a carrier failure after commit leaves the sale cancelled', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { order } = await aLabelledSale(c)
      const view = await orders.cancelSale(
        order.id,
        { reason: REASON },
        {
          reconcileIntentFor: async () => null,
          cancelIntent: async () => undefined,
          voidLabel: async (): Promise<undefined> => {
            throw new Error('fedex is down')
          },
        }
      )
      assert.ok(view.order.cancelled_at)
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('a sale with no payment intent cancels and makes no Stripe cancel', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { order, shipment } = await aLabelledSale(c)
      const { seen, reads, cancels, world: w } = world(c, order.id, { live: null })
      const view = await orders.cancelSale(order.id, { reason: REASON }, w)
      assert.ok(view.order.cancelled_at)
      assert.deepEqual(reads, [order.id])
      assert.deepEqual(cancels, [], 'Stripe was asked to cancel an intent the sale does not have')
      assert.deepEqual(seen, [`void:${shipment.id}`])
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('a sale whose live intent is already canceled cancels and makes no Stripe cancel', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { order, shipment } = await aLabelledSale(c)
      const {
        seen,
        reads,
        cancels,
        world: w,
      } = world(c, order.id, {
        live: { id: 'pi_gone', status: 'canceled' },
      })
      const view = await orders.cancelSale(order.id, { reason: REASON }, w)
      assert.ok(view.order.cancelled_at)
      assert.deepEqual(reads, [order.id])
      assert.deepEqual(cancels, [], 'Stripe was asked to cancel an intent it had cancelled')
      assert.deepEqual(seen, [`void:${shipment.id}`])
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

for (const status of ['processing', 'succeeded']) {
  test(`a sale whose live intent is ${status} is refused with a Conflict that names the refund, and its credit reserve stays`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const { buyer, order } = await aLabelledSale(c, 1000)
        await credit.reserve(buyer.id, 50, order.id, c)
        const {
          seen,
          reads,
          cancels,
          world: w,
        } = world(c, order.id, {
          live: { id: 'pi_taken', status },
        })

        await assert.rejects(orders.cancelSale(order.id, { reason: REASON }, w), (err: unknown) => {
          assert.equal(statusOfDomainError(err), 409)
          assert.match(String((err as Error).message), /refund/i)
          if (status === 'processing') assert.match(String((err as Error).message), /wait/i)
          else assert.doesNotMatch(String((err as Error).message), /wait/i)
          return true
        })
        assert.deepEqual(reads, [order.id], 'the live intent was not read')
        assert.deepEqual(cancels, [], 'Stripe was asked to cancel a payment it is taking')
        assert.deepEqual(seen, [], 'a label was voided for a sale that stays')
        assert.equal(await ledgerTypeOf(c, order.id), 'Reserve', 'the credit reserve was released')
        assert.equal(await cancelledAtOf(c, order.id), null)
      },
      { actor: opts.actor, lock: opts.lock }
    )
  })
}

test('a failed Stripe cancel rejects the cancel with its own error, and the sale is not cancelled', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { buyer, order } = await aLabelledSale(c, 1000)
      await credit.reserve(buyer.id, 50, order.id, c)
      const refusal = stripeRefusal()
      const { seen, reads, cancels, world: w } = world(c, order.id, { refusal })

      await assert.rejects(orders.cancelSale(order.id, { reason: REASON }, w), (err: unknown) => {
        assert.strictEqual(err, refusal)
        return true
      })
      assert.deepEqual(reads, [order.id])
      assert.deepEqual(cancels, ['pi_open'])
      assert.deepEqual(seen, [], 'a label was voided for a sale that stays')
      assert.equal(await ledgerTypeOf(c, order.id), 'Reserve', 'the credit reserve was released')
      assert.equal(await cancelledAtOf(c, order.id), null)
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('a sale whose database cancel did not commit after Stripe cancelled the intent cancels on the second try without a Stripe call', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { buyer, order, shipment } = await aLabelledSale(c, 1000)
      await credit.reserve(buyer.id, 50, order.id, c)
      const first = world(c, order.id, {
        onCancel: async () => {
          await c.query(`UPDATE shipping.shipments SET shipped_at = now() WHERE id = $1`, [
            shipment.id,
          ])
        },
      })

      await assert.rejects(
        orders.cancelSale(order.id, { reason: REASON }, first.world),
        /has shipped/
      )
      assert.deepEqual(first.cancels, ['pi_open'], 'Stripe was not asked to cancel the intent')
      assert.equal(await cancelledAtOf(c, order.id), null)
      assert.equal(await ledgerTypeOf(c, order.id), 'Reserve', 'the credit reserve was released')

      await c.query(`UPDATE shipping.shipments SET shipped_at = NULL WHERE id = $1`, [shipment.id])
      const second = world(c, order.id, { live: { id: 'pi_open', status: 'canceled' } })
      const view = await orders.cancelSale(order.id, { reason: REASON }, second.world)

      assert.ok(view.order.cancelled_at)
      assert.deepEqual(second.cancels, [], 'Stripe was asked to cancel an intent it had cancelled')
      assert.equal(await ledgerTypeOf(c, order.id), 'Released')
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

// The cases below run the real door and the real Stripe cancel against a cassette, so what
// they read back is what the sale cancel stores. Only the label void is faked.
const realWorld = (): typeof orders.SALE_CANCEL_WORLD => ({
  ...orders.SALE_CANCEL_WORLD,
  voidLabel: async () => undefined,
})

const stripeCalls = () => ({
  reads: vi.spyOn(stripeClient.paymentIntents, 'retrieve'),
  cancels: vi.spyOn(stripeClient.paymentIntents, 'cancel'),
})

const anOwingSale = async (c: PoolClient, cents: number, funds = 0) => {
  const buyer = await aUser(c, { funds })
  const order = await anOrder(c, buyer, { direction: 'sale' })
    .withLots(1)
    .withTotals({ post_charges_amount: cents / 100 })
  const shipment = await aShipment(c, order)
  return { buyer, order, shipment }
}

const storeOpenIntent = async (
  c: PoolClient,
  buyer: { id: string },
  order_id: string,
  ref: string,
  cents: number
) => {
  await paymentsService.recordIntent(
    { id: ref, status: 'requires_payment_method', amount: cents },
    { session_id: anUnknownId(), user_id: buyer.id },
    'sales_order_checkout',
    undefined,
    c
  )
  await paymentsService.attachOrder(ref, order_id, c)
}

const storedIntent = async (c: PoolClient, ref: string) =>
  (
    await c.query(
      `SELECT i.status, a.status AS attempt, (i.amount_expected * 100)::int AS cents,
              (a.amount * 100)::int AS attempt_cents
         FROM payments.intents i
         JOIN payments.attempts a ON a.intent_id = i.id
        WHERE a.provider_ref = $1`,
      [ref]
    )
  ).rows[0]

test('a sale whose live intent is canceled stores canceled on the intent row, so placement does not find it open', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { buyer, order } = await anOwingSale(c, 4200)
      const ref = 'pi_cassette_sale_cancel_canceled'
      await storeOpenIntent(c, buyer, order.id, ref, 4200)
      assert.equal(
        (await intents.findOpenForUser(buyer.id, c))?.payment_intent_id,
        ref,
        'the intent was not open before the cancel'
      )
      const calls = stripeCalls()

      const view = await withCassette('stripe/sale-cancel-live-canceled.json', () =>
        orders.cancelSale(order.id, { reason: REASON }, realWorld())
      )

      assert.ok(view.order.cancelled_at)
      assert.deepEqual(await storedIntent(c, ref), {
        status: 'canceled',
        attempt: 'canceled',
        cents: 4200,
        attempt_cents: 4200,
      })
      assert.equal(
        await intents.findOpenForUser(buyer.id, c),
        undefined,
        'placement would find the cancelled intent open'
      )
      assert.equal(calls.reads.mock.calls.length, 1, 'the live intent was not read once')
      assert.equal(
        calls.cancels.mock.calls.length,
        0,
        'Stripe was asked to cancel a cancelled intent'
      )
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

for (const live of [
  {
    status: 'processing',
    cassette: 'stripe/sale-cancel-live-processing.json',
    ref: 'pi_cassette_sale_cancel_processing',
    refundable: 0,
  },
  {
    status: 'succeeded',
    cassette: 'stripe/sale-cancel-live-succeeded.json',
    ref: 'pi_cassette_sale_cancel_succeeded',
    refundable: 42,
  },
]) {
  test(`a sale whose live intent is ${live.status} is refused, and the intent row stores ${live.status}`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const { buyer, order } = await anOwingSale(c, 4200)
        await storeOpenIntent(c, buyer, order.id, live.ref, 4200)
        const calls = stripeCalls()

        await withCassette(live.cassette, () =>
          assert.rejects(
            orders.cancelSale(order.id, { reason: REASON }, realWorld()),
            (err: unknown) => {
              assert.equal(statusOfDomainError(err), 409)
              assert.match(String((err as Error).message), /refund/i)
              return true
            }
          )
        )

        const stored = await storedIntent(c, live.ref)
        assert.equal(stored.status, live.status, 'the intent row did not take the live status')
        assert.equal(stored.attempt, live.status, 'the attempt row did not take the live status')
        assert.equal((await orderRead.view(order.id, c))!.payment.refundable, live.refundable)
        assert.equal(await cancelledAtOf(c, order.id), null)
        assert.deepEqual(
          await mailOf(c, order.id, buyer.email),
          { recorded: 0, delivered: 0 },
          'the refused cancel sent or recorded an order placed email'
        )
        assert.equal(calls.reads.mock.calls.length, 1, 'the live intent was not read once')
        assert.equal(
          calls.cancels.mock.calls.length,
          0,
          'Stripe was asked to cancel a payment it is taking'
        )
      },
      { actor: opts.actor, lock: opts.lock }
    )
  })
}

test('a sale cancel that has Stripe cancel an open intent stores the status and amounts Stripe returned from the cancel', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { buyer, order } = await anOwingSale(c, 4200)
      const ref = 'pi_cassette_sale_cancel_open'
      await storeOpenIntent(c, buyer, order.id, ref, 4200)
      const calls = stripeCalls()

      const view = await withCassette('stripe/sale-cancel-open.json', () =>
        orders.cancelSale(order.id, { reason: REASON }, realWorld())
      )

      assert.ok(view.order.cancelled_at)
      assert.deepEqual(
        await storedIntent(c, ref),
        { status: 'canceled', attempt: 'canceled', cents: 4300, attempt_cents: 4300 },
        'the row holds something other than the object the Stripe cancel returned'
      )
      assert.equal(calls.reads.mock.calls.length, 1, 'the live intent was not read once')
      assert.equal(calls.cancels.mock.calls.length, 1, 'Stripe was not asked to cancel the intent')
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('a sale cancel whose Stripe cancel answers that the intent is cancelled already cancels the sale, and the intent row keeps its amounts', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { buyer, order } = await anOwingSale(c, 4200)
      const ref = 'pi_cassette_sale_cancel_already'
      await storeOpenIntent(c, buyer, order.id, ref, 4200)
      const before = await storedIntent(c, ref)
      assert.deepEqual(before, {
        status: 'requires_payment_method',
        attempt: 'requires_payment_method',
        cents: 4200,
        attempt_cents: 4200,
      })
      const calls = stripeCalls()

      const view = await withCassette('stripe/sale-cancel-already-canceled.json', () =>
        orders.cancelSale(order.id, { reason: REASON }, realWorld())
      )

      assert.ok(view.order.cancelled_at)
      assert.deepEqual(
        await storedIntent(c, ref),
        { ...before, status: 'canceled', attempt: 'canceled' },
        'the row did not take canceled with its amounts unchanged'
      )
      assert.equal(calls.cancels.mock.calls.length, 1, 'Stripe was not asked to cancel the intent')
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('a sale whose live succeeded payment covers less than the order owes is refused, stored succeeded and reported once', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { buyer, order } = await anOwingSale(c, 10000, 1000)
      const ref = 'pi_cassette_sale_cancel_succeeded'
      await storeOpenIntent(c, buyer, order.id, ref, 10000)
      await credit.reserve(buyer.id, 5, order.id, c)
      await c.query(
        `INSERT INTO payments.transfers (order_id, amount, kind, rail, state)
         VALUES ($1, 100, 'charge', 'CARD', 'Due')`,
        [order.id]
      )
      reported.length = 0

      await withCassette('stripe/sale-cancel-live-succeeded.json', () =>
        assert.rejects(
          orders.cancelSale(order.id, { reason: REASON }, realWorld()),
          (err: unknown) => {
            assert.equal(statusOfDomainError(err), 409)
            assert.match(String((err as Error).message), /refund/i)
            return true
          }
        )
      )

      assert.equal((await storedIntent(c, ref)).status, 'succeeded')
      assert.equal(reported.length, 1, 'the short payment was not reported exactly once')
      assert.equal(reported[0]?.extra?.order_id, order.id, 'the report does not name the order')
      assert.equal(
        (
          await c.query(
            `SELECT state FROM payments.transfers WHERE order_id = $1 AND kind = 'charge'`,
            [order.id]
          )
        ).rows[0].state,
        'Due',
        'the order settled'
      )
      assert.equal(await ledgerTypeOf(c, order.id), 'Reserve', 'the credit reserve was resolved')
      assert.equal(await cancelledAtOf(c, order.id), null)
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('a sale whose live intent is requires_capture has Stripe cancel it once, stores canceled and cancels the order', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { buyer, order } = await anOwingSale(c, 4200)
      const ref = 'pi_cassette_sale_cancel_capture'
      await storeOpenIntent(c, buyer, order.id, ref, 4200)
      const calls = stripeCalls()

      const view = await withCassette('stripe/sale-cancel-requires-capture.json', () =>
        orders.cancelSale(order.id, { reason: REASON }, realWorld())
      )

      assert.ok(view.order.cancelled_at)
      assert.deepEqual(await storedIntent(c, ref), {
        status: 'canceled',
        attempt: 'canceled',
        cents: 4200,
        attempt_cents: 4200,
      })
      assert.equal(calls.reads.mock.calls.length, 1, 'the live intent was not read once')
      assert.equal(
        calls.cancels.mock.calls.length,
        1,
        'Stripe was not asked to cancel the intent once'
      )
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('a sale refused under the lock after Stripe cancelled its intent says the payment was cancelled at Stripe', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { buyer, order, shipment } = await anOwingSale(c, 4200)
      const ref = 'pi_cassette_sale_cancel_open'
      await storeOpenIntent(c, buyer, order.id, ref, 4200)
      const calls = stripeCalls()
      const shipsAfterStripeCancel: typeof orders.SALE_CANCEL_WORLD = {
        ...realWorld(),
        cancelIntent: async (...args: Parameters<typeof orders.SALE_CANCEL_WORLD.cancelIntent>) => {
          const cancelled = await orders.SALE_CANCEL_WORLD.cancelIntent(...args)
          await c.query(`UPDATE shipping.shipments SET shipped_at = now() WHERE id = $1`, [
            shipment.id,
          ])
          return cancelled
        },
      }

      await withCassette('stripe/sale-cancel-open.json', () =>
        assert.rejects(
          orders.cancelSale(order.id, { reason: REASON }, shipsAfterStripeCancel),
          (err: unknown) => {
            const message = String((err as Error).message)
            assert.equal(statusOfDomainError(err), 409)
            assert.match(message, /has shipped/)
            assert.match(message, /payment/i)
            assert.match(message, /cancell?ed at Stripe/i)
            return true
          }
        )
      )

      assert.equal(calls.cancels.mock.calls.length, 1, 'Stripe did not cancel the intent first')
      assert.equal(await cancelledAtOf(c, order.id), null)
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('a sale with no intent that is refused under the lock does not say a payment was cancelled at Stripe', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { order, shipment } = await aLabelledSale(c)
      const w: typeof orders.SALE_CANCEL_WORLD = {
        reconcileIntentFor: async () => {
          await c.query(`UPDATE shipping.shipments SET shipped_at = now() WHERE id = $1`, [
            shipment.id,
          ])
          return null
        },
        cancelIntent: async () => undefined,
        voidLabel: async () => undefined,
      }

      await assert.rejects(orders.cancelSale(order.id, { reason: REASON }, w), (err: unknown) => {
        const message = String((err as Error).message)
        assert.equal(statusOfDomainError(err), 409)
        assert.match(message, /has shipped/)
        assert.doesNotMatch(message, /stripe/i)
        return true
      })
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('a sale that cannot be cancelled is refused before its live intent is read', async () => {
  await inPinnedTransaction(
    async (c) => {
      const paid = await aLabelledSale(c)
      await pay(c, paid.buyer, paid.order.id)
      const first = world(c, paid.order.id, { live: { id: 'pi_taken', status: 'processing' } })
      await assert.rejects(
        orders.cancelSale(paid.order.id, { reason: REASON }, first.world),
        /refund the money first/
      )
      assert.deepEqual(first.reads, [], 'Stripe was read for a paid sale')
      assert.deepEqual(first.cancels, [], 'Stripe was asked to cancel a paid sale')
      assert.deepEqual(first.seen, [])

      const shipped = await aLabelledSale(c)
      await c.query(`UPDATE shipping.shipments SET shipped_at = now() WHERE id = $1`, [
        shipped.shipment.id,
      ])
      const second = world(c, shipped.order.id)
      await assert.rejects(
        orders.cancelSale(shipped.order.id, { reason: REASON }, second.world),
        /has shipped/
      )
      assert.deepEqual(second.reads, [], 'Stripe was read for a shipped sale')
      assert.deepEqual(second.cancels, [], 'Stripe was asked to cancel a shipped sale')
      assert.deepEqual(second.seen, [])
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('a paid sale is refused until a refund covers the charge; no write', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { buyer, order } = await aLabelledSale(c)
      await pay(c, buyer, order.id)
      const before = await orderRead.view(order.id)
      assert.ok(
        !before!.actions.some((a) => a.name === 'cancel'),
        'cancel was offered on a paid sale'
      )
      const { seen, world: w } = world(c, order.id)
      await assert.rejects(
        orders.cancelSale(order.id, { reason: REASON }, w),
        /refund the money first/
      )
      assert.deepEqual(seen, [])
      const row = await c.query(`SELECT cancelled_at FROM orders.orders WHERE id = $1`, [order.id])
      assert.equal(row.rows[0].cancelled_at, null)
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('a shipped sale and a cancel with no reason are refused', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { order, shipment } = await aLabelledSale(c)
      const { world: w } = world(c, order.id)
      await assert.rejects(orders.cancelSale(order.id, {}, w), /reason/)
      await c.query(`UPDATE shipping.shipments SET shipped_at = now() WHERE id = $1`, [shipment.id])
      await assert.rejects(orders.cancelSale(order.id, { reason: REASON }, w), /has shipped/)
    },
    { actor: opts.actor, lock: opts.lock }
  )
})

test('http: a paid sale cancel answers 409', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { buyer, order } = await aLabelledSale(c)
      await pay(c, buyer, order.id)
      await asAdmin(TEST_ACTOR, async () => {
        const res = await request(app)
          .post(`/api/orders/${order.id}/cancel`)
          .send({ reason: REASON })
        assert.equal(res.status, 409, res.text)
      })
    },
    { actor: opts.actor, lock: opts.lock }
  )
})
