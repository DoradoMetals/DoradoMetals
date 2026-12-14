import { test, afterAll } from 'vitest'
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
import * as paymentsService from '#transactions/service.ts'
import * as credit from '#transactions/credit/service.ts'
import { statusOfDomainError } from '#shared/errors.ts'
import * as orders from '#orders/service.ts'
import * as orderRead from '#orders/read.ts'
import type { StripeIntentLike } from '#providers/stripe/stripe.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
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
    liveIntentFor: async (id: string) => {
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
          liveIntentFor: async () => null,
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
