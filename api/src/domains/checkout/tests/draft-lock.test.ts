import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import {
  aCart,
  aHandover,
  aProduct,
  aUser,
  aVisitor,
  paymentMethodId,
} from '#shared/testing/builders/index.ts'
import { BEGIN, afterStatement } from '#shared/testing/statement-log.ts'
import { aCustomerBody, storedChoices } from '#shared/testing/fulfillment-choices.ts'
import {
  INSERTS_ORDER,
  LOCKS_CHECKOUT_FOR_UPDATE,
  READS_CHECKOUT,
  WRITES,
  aPlaceablePurchase,
  assertWriteLockedFirst,
  besideTheLock,
  inside,
  quoted,
  recorded,
  spansOf,
} from '#shared/testing/draft-lock.ts'
import { adoptAnonymousCheckout } from '#checkout/adopt.ts'
import withTransaction from '#shared/db/withTransaction.ts'
import * as checkouts from '#db/checkout/checkouts/repo.ts'

// Every write to a draft takes the checkout lock first; a draft that was placed is written as a new one.

await mockSessions()
const { default: app } = await import('#app')
const place = await import('#orders/place.ts')
const checkoutService = await import('#checkout/service.ts')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS],
  })

const NO_WORLD: typeof place.LIVE = {
  buyLabel: async () => {},
  authorize: async () => {},
  confirm: async () => {},
}

const READS_IN_TRANSACTION = (sql: string, { inTransaction }: { inTransaction: boolean }) =>
  inTransaction && READS_CHECKOUT(sql)

const payoutForm = (account_number: string) => ({
  direction: 'purchase',
  method: 'ACH',
  account_holder_name: 'Draft Lock Test',
  bank_name: 'Test Bank',
  account_type: 'Checking',
  routing_number: '021000021',
  account_number,
})

// One value for what a payout row holds, computed and compared in the database.
async function printOf(c: PoolClient, details_id: string): Promise<string | undefined> {
  const { rows } = await c.query<{ print: string }>(
    `SELECT md5(ROW(method_id, account_holder, bank_name, account_type, last_four,
                    routing_last_four, routing_number_encrypted, account_number_encrypted,
                    encryption_key_id)::text) AS print
       FROM payments.details WHERE id = $1`,
    [details_id]
  )
  return rows[0]?.print
}

async function lotsOf(c: PoolClient, order_id: string) {
  const { rows } = await c.query(
    `SELECT ol.lot_id, li.bullion_id, li.metal_id, li.quantity, li.pre_melt, li.purity
       FROM orders.lots ol JOIN inventory.lots li ON li.id = ol.lot_id
      WHERE ol.order_id = $1 ORDER BY ol.lot_id`,
    [order_id]
  )
  return rows
}

test('PATCH /api/checkout sends BEGIN, then the checkout FOR UPDATE, then every statement on that connection', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const payment_method_id = await paymentMethodId(c, 'ACH', 'purchase')
    const { log, via, stop } = recorded()
    const res = await as(draft.person, () =>
      request(app).patch('/api/checkout').send({ direction: 'purchase', payment_method_id })
    ).finally(stop)
    assert.equal(res.status, 200, res.text)
    assertWriteLockedFirst(log, via, 'PATCH /api/checkout')
  })
})

test('POST /api/checkout/payout sends BEGIN, then the checkout FOR UPDATE, then every statement on that connection', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT', { payout: false })
    const { log, via, stop } = recorded()
    const res = await as(draft.person, () =>
      request(app).post('/api/checkout/payout').send(payoutForm('000123456789'))
    ).finally(stop)
    assert.equal(res.status, 200, res.text)
    assertWriteLockedFirst(log, via, 'POST /api/checkout/payout')
  })
})

test('the linked-payout write takes the checkout FOR UPDATE first in its transaction', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT', { payout: false })
    const { log, via, stop } = recorded()
    await withTransaction((tx) =>
      checkoutService.saveLinkedPayout(draft.person.id, { method: 'ECHECK' }, tx)
    ).finally(stop)
    assertWriteLockedFirst(log, via, 'the linked-payout write')
  })
})

test('PUT /api/checkout/lots sends BEGIN, then the checkout FOR UPDATE, then every statement on that connection', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const product = await aProduct(c)
    const { log, via, stop } = recorded()
    const res = await as(draft.person, () =>
      request(app)
        .put('/api/checkout/lots')
        .query({ direction: 'purchase' })
        .send({ lots: [{ bullion_id: product.id, quantity: 1 }] })
    ).finally(stop)
    assert.equal(res.status, 200, res.text)
    assertWriteLockedFirst(log, via, 'PUT /api/checkout/lots')
  })
})

test('DELETE /api/checkout/lots opens one transaction, and sends BEGIN, then the checkout FOR UPDATE, then every statement on that connection', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const { log, via, stop } = recorded()
    const res = await as(draft.person, () =>
      request(app).delete('/api/checkout/lots').query({ direction: 'purchase' })
    ).finally(stop)
    assert.equal(res.status, 200, res.text)
    assert.equal(res.body.removed, 1)
    assert.equal(
      log.filter((sql) => BEGIN.test(sql)).length,
      1,
      'the delete opened another transaction'
    )
    assertWriteLockedFirst(log, via, 'DELETE /api/checkout/lots')
  })
})

test('clearLots called with an executor runs on it and opens no transaction of its own', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const { log, via, stop } = recorded()
    const removed = await pool
      .connect()
      .then((tx) => checkoutService.clearLots(draft.person.id, 'purchase', tx))
      .finally(stop)
    assert.equal(removed, 1)
    assert.deepEqual(
      log.filter((sql) => BEGIN.test(sql)).map(quoted),
      [],
      'clearLots opened a transaction'
    )
    assert.deepEqual(
      [...new Set(via)],
      ['connection 1'],
      'clearLots sent a statement on another connection than the one it was given'
    )
  })
})

test('POST /api/checkout/payout just after the placement committed writes a new payout row, and the row the order names keeps its method, holder, last four and sealed numbers', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT', { payout: false })
    const saved = await as(draft.person, () =>
      request(app).post('/api/checkout/payout').send(payoutForm('000123456789'))
    )
    assert.equal(saved.status, 200, saved.text)
    const named = saved.body.payment_details_id as string
    const before = await printOf(c, named)
    let order_id = ''
    const hook = besideTheLock(READS_IN_TRANSACTION, async () => {
      order_id = (await place.place(draft.checkout_id, NO_WORLD)).order.id
    })
    const res = await as(draft.person, () =>
      request(app).post('/api/checkout/payout').send(payoutForm('000999999999'))
    ).finally(hook.stop)
    assert.ok(hook.ran(), 'the placement never ran')
    assert.equal(res.status, 200, res.text)
    const {
      rows: [totals],
    } = await c.query<{ payout_details_id: string }>(
      `SELECT payout_details_id FROM orders.transactions WHERE order_id = $1`,
      [order_id]
    )
    assert.equal(totals?.payout_details_id, named, 'the order names another payout row')
    const after = await printOf(c, named)
    assert.ok(
      before !== undefined && after === before,
      'the payout row the order names was rewritten'
    )
    const row = await checkouts.getOne(draft.checkout_id, c)
    assert.ok(row?.payment_details_id, 'the checkout names no payout row')
    assert.notEqual(row.payment_details_id, named, 'the checkout names the payout row of the order')
    const {
      rows: [shared],
    } = await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM payments.details d
        WHERE d.user_id = $1
          AND EXISTS (SELECT 1 FROM orders.transactions t WHERE t.payout_details_id = d.id)
          AND EXISTS (SELECT 1 FROM checkout.checkouts k WHERE k.payment_details_id = d.id)`,
      [draft.person.id]
    )
    assert.equal(shared?.n, 0, 'a payout row is named by an order and by a checkout')
  })
})

test('PUT /api/checkout/lots just after the placement committed leaves the new basket on the checkout, and the order keeps its lots', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const product = await aProduct(c)
    let placed: unknown[] = []
    let wrote = false
    const write = async () => {
      const {
        rows: [order],
      } = await c.query<{ id: string }>(`SELECT id FROM orders.orders WHERE user_id = $1`, [
        draft.person.id,
      ])
      placed = await lotsOf(c, order!.id)
      const res = await as(draft.person, () =>
        request(app)
          .put('/api/checkout/lots')
          .query({ direction: 'purchase' })
          .send({ lots: [{ bullion_id: product.id, quantity: 1 }] })
      )
      assert.equal(res.status, 200, res.text)
    }
    const hook = afterStatement((sql) => {
      if (INSERTS_ORDER(sql)) wrote = true
      return wrote && /^\s*COMMIT\s*$/i.test(sql)
    }, write)
    const order = await place.place(draft.checkout_id, NO_WORLD).finally(hook.stop)
    assert.ok(hook.ran(), 'the placement never committed')
    assert.equal(placed.length, 1, 'the placement wrote no lot')
    assert.deepEqual(await lotsOf(c, order.order.id), placed, 'the lots of the order changed')
    const { rows } = await c.query<{ bullion_id: string }>(
      `SELECT li.bullion_id FROM checkout.lots cl JOIN inventory.lots li ON li.id = cl.lot_id
        WHERE cl.checkout_id = $1`,
      [draft.checkout_id]
    )
    assert.deepEqual(
      rows.map((r) => r.bullion_id),
      [product.id],
      'the checkout does not hold the new basket'
    )
  })
})

test("the adoption locks the visitor's checkout FOR UPDATE, then the account's, before its first write, on its connection", async () => {
  await inWorld(async (c) => {
    const visitor = await aVisitor(c)
    const customer = await aUser(c)
    const product = await aProduct(c)
    const theirs = await aCart(c, visitor, { direction: 'purchase' }).withBullion(product, 1)
    const mine = await aCart(c, customer, { direction: 'purchase' })
    const { log, via, values, stop } = recorded()
    await withTransaction((tx) => adoptAnonymousCheckout(visitor.id, customer.id, tx)).finally(stop)
    const span = spansOf(log, via)[0]
    assert.ok(span, 'the adoption opened no transaction')
    const body = inside(log, span)
    const locks = (ids: string[]) =>
      body.find(
        (at) => LOCKS_CHECKOUT_FOR_UPDATE(log[at]!) && ids.some((id) => values[at]!.includes(id))
      ) ?? -1
    const visitorLock = locks([visitor.id, theirs.id])
    const accountLock = locks([customer.id, mine.id])
    const write = body.find((at) => WRITES(log[at]!)) ?? -1
    assert.ok(write >= 0, 'the adoption wrote nothing')
    assert.ok(visitorLock >= 0, "the adoption did not lock the visitor's checkout")
    assert.ok(accountLock >= 0, "the adoption did not lock the account's checkout")
    assert.ok(visitorLock < accountLock, "the account's checkout was locked before the visitor's")
    assert.ok(accountLock < write, 'the adoption wrote before it locked both checkouts')
    assert.deepEqual(
      body.filter((at) => via[at] !== span.via).map((at) => quoted(log[at])),
      [],
      'the adoption sent a statement on another connection inside its transaction'
    )
  })
})

test('a visitor PATCH of the draft that ends before the adoption takes the locks, then the adoption: both end with no error, and the basket and its choices are on the account', async () => {
  await inWorld(async (c) => {
    const visitor = await aVisitor(c)
    const customer = await aUser(c)
    const product = await aProduct(c)
    const theirs = await aCart(c, visitor, { direction: 'purchase' }).withBullion(product, 1)
    const draft = await aHandover(c, theirs.id)
    await aCart(c, customer, { direction: 'purchase' })
    const body = await aCustomerBody(c, visitor, 'SHIPMENT')
    const res = await as(visitor, () =>
      request(app).patch(`/api/fulfillments/${draft.fulfillment.id}`).send(body)
    )
    assert.equal(res.status, 200, res.text)
    await withTransaction((tx) => adoptAnonymousCheckout(visitor.id, customer.id, tx))
    const row = await checkouts.findFor(customer.id, 'purchase', c)
    assert.equal(row?.fulfillment_id, draft.fulfillment.id, 'the draft is not on the account')
    const { rows } = await c.query<{ bullion_id: string }>(
      `SELECT li.bullion_id FROM checkout.lots cl JOIN inventory.lots li ON li.id = cl.lot_id
        WHERE cl.checkout_id = $1`,
      [row!.id]
    )
    assert.deepEqual(
      rows.map((r) => r.bullion_id),
      [product.id],
      'the basket is not on the account'
    )
    const { shipment } = await storedChoices(c, draft.fulfillment.id)
    for (const [key, value] of Object.entries(body.shipment!)) {
      assert.equal((shipment as Record<string, unknown> | null)?.[key], value, `${key} was lost`)
    }
  })
})
