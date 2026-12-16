import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { restoreSessions, mockSessions } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { BEGIN, END, atStatement } from '#shared/testing/statement-log.ts'
import { aProduct, type BuiltProduct, type BuiltUser } from '#shared/testing/builders/index.ts'
import {
  INSERTS_ORDER,
  LISTS_BASKET,
  LOCKS_CHECKOUT_FOR_UPDATE,
  WRITES,
  aPlaceablePurchase,
  aPlaceableSale,
  anOpenIntent,
  assertPlacementLocksFirst,
  besideTheLock,
  inside,
  locksRow,
  quoted,
  recorded,
  spanHolding,
  spansOf,
  type PlaceableDraft,
} from '#shared/testing/draft-lock.ts'
import * as pricing from '#pricing/index.ts'

// A draft places once, and a sale that replaces an earlier unpaid order does it in one transaction.

await mockSessions()
const place = await import('#orders/place.ts')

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

const kindOf = (err: unknown) => (err as { kind?: string }).kind
const isIncomplete = (e: unknown) =>
  kindOf(e) === 'invalid' && /the checkout is not complete/.test(String((e as Error).message))

const ordersOf = async (c: PoolClient, user_id: string) =>
  (
    await c.query<{ id: string }>(
      `SELECT id FROM orders.orders WHERE user_id = $1 ORDER BY number`,
      [user_id]
    )
  ).rows.map((r) => r.id)

// What a later write must leave as it was: the order, its credit, the balance and the intent.
async function standing(c: PoolClient, order_id: string, user_id: string, provider_ref: string) {
  const {
    rows: [row],
  } = await c.query(
    `SELECT (SELECT cancelled_at FROM orders.orders WHERE id = $1) AS cancelled_at,
            (SELECT COALESCE(jsonb_agg(jsonb_build_object('type', type, 'amount', amount)
                                       ORDER BY created_at, id), '[]'::jsonb)
               FROM payments.ledger WHERE order_id = $1) AS ledger,
            (SELECT dorado_funds FROM auth.users WHERE id = $2) AS funds,
            (SELECT i.order_id FROM payments.intents i
               JOIN payments.attempts a ON a.intent_id = i.id
              WHERE a.provider_ref = $3) AS intent_order_id`,
    [order_id, user_id, provider_ref]
  )
  return row
}

test('a second placement of a purchase draft that takes the lock after the first committed is refused as incomplete, and one order exists', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const first = async () => {
      await place.place(draft.checkout_id, NO_WORLD)
    }
    const hook = besideTheLock(LISTS_BASKET, first)
    await assert
      .rejects(() => place.place(draft.checkout_id, NO_WORLD), isIncomplete)
      .finally(hook.stop)
    assert.ok(hook.ran(), 'the first placement never ran')
    assert.equal((await ordersOf(c, draft.person.id)).length, 1, 'a second order was written')
  })
})

test('a second placement of a sale with a card part that takes the lock after the first committed is refused as incomplete, and the first order, its reservation and the intent stand', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceableSale(c, { funds: 100, method: 'CARD' })
    const provider_ref = await anOpenIntent(c, draft.person.id)
    let after: Record<string, unknown> | undefined
    let first_id = ''
    const first = async () => {
      first_id = (await place.place(draft.checkout_id, NO_WORLD)).order.id
      after = await standing(c, first_id, draft.person.id, provider_ref)
    }
    const hook = besideTheLock(LISTS_BASKET, first)
    await assert
      .rejects(() => place.place(draft.checkout_id, NO_WORLD), isIncomplete)
      .finally(hook.stop)
    assert.ok(hook.ran(), 'the first placement never ran')
    assert.deepEqual(await ordersOf(c, draft.person.id), [first_id], 'a second order was written')
    assert.equal(after?.intent_order_id, first_id, 'the first placement did not take the intent')
    assert.deepEqual(
      await standing(c, first_id, draft.person.id, provider_ref),
      after,
      'the refused placement changed the first order, its credit or the intent'
    )
  })
})

type Earlier = PlaceableDraft & { earlier_id: string; provider_ref: string; intent_id: string }

// An unpaid sale holds the intent and a credit reservation, and the same checkout holds a new draft.
async function anEarlierUnpaidSale(
  c: PoolClient,
  options: { person?: BuiltUser; product?: BuiltProduct; earlier?: number } = {}
): Promise<Earlier> {
  const first = await aPlaceableSale(c, {
    person: options.person,
    funds: FUNDS,
    method: 'CARD',
    product: options.product,
    quantity: options.earlier ?? 1,
  })
  const provider_ref = await anOpenIntent(c, first.person.id)
  const earlier = await place.place(first.checkout_id, NO_WORLD)
  const draft = await aPlaceableSale(c, {
    person: first.person,
    method: 'CARD',
    product: options.product,
  })
  const {
    rows: [intent],
  } = await c.query<{ id: string; order_id: string | null }>(
    `SELECT i.id, i.order_id FROM payments.intents i
       JOIN payments.attempts a ON a.intent_id = i.id WHERE a.provider_ref = $1`,
    [provider_ref]
  )
  assert.equal(intent?.order_id, earlier.order.id, 'the earlier sale does not hold the intent')
  return { ...draft, earlier_id: earlier.order.id, provider_ref, intent_id: intent!.id }
}

const FUNDS = 100

const cents = (amount: number): number => Math.round(amount * 100)

const fundsOf = async (c: PoolClient, user_id: string): Promise<number> =>
  Number(
    (await c.query(`SELECT dorado_funds FROM auth.users WHERE id = $1`, [user_id])).rows[0]
      ?.dorado_funds
  )

const reservedBy = async (c: PoolClient, order_id: string) =>
  (
    await c.query<{ type: string; amount: string }>(
      `SELECT type, amount FROM payments.ledger WHERE order_id = $1 ORDER BY created_at, id`,
      [order_id]
    )
  ).rows.map((row) => ({ type: row.type, amount: Number(row.amount) }))

const totalsOf = async (c: PoolClient, order_id: string) => {
  const {
    rows: [row],
  } = await c.query(
    `SELECT total, funds, post_charges_amount FROM orders.transactions WHERE order_id = $1`,
    [order_id]
  )
  return {
    total: Number(row?.total),
    funds: Number(row?.funds),
    card: Number(row?.post_charges_amount),
  }
}

// The price of the draft with the released credit back on the balance, read and then undone.
async function priceAfterRelease(c: PoolClient, draft: Earlier, released: number) {
  await c.query('SAVEPOINT priced_after_release')
  await c.query(`UPDATE auth.users SET dorado_funds = dorado_funds + $2 WHERE id = $1`, [
    draft.person.id,
    released,
  ])
  const quote = await pricing.priceCheckout(draft.checkout_id, c)
  await c.query('ROLLBACK TO SAVEPOINT priced_after_release')
  assert.equal(quote.direction, 'sale')
  return quote.direction === 'sale'
    ? {
        total: Number(quote.order_total),
        credit: Number(quote.pre_charges_amount),
        card: Number(quote.post_charges_amount),
      }
    : { total: 0, credit: 0, card: 0 }
}

function cardWorld() {
  const authorized: { payment_intent_id: string; cents: number }[] = []
  const world: typeof place.LIVE = {
    ...NO_WORLD,
    authorize: async (payment_intent_id, cents) => {
      authorized.push({ payment_intent_id, cents })
    },
  }
  return { world, authorized }
}

const intentOrderOf = async (c: PoolClient, intent_id: string) =>
  (await c.query(`SELECT order_id FROM payments.intents WHERE id = $1`, [intent_id])).rows[0]
    ?.order_id ?? null

const CANCELS = (earlier_id: string) => (sql: string, params: unknown[]) =>
  /\bUPDATE\s+orders\.orders\b/i.test(sql) &&
  /cancelled_at/i.test(sql) &&
  params.includes(earlier_id)

test('a sale that replaces an earlier unpaid order cancels it in the transaction that writes the new order', async () => {
  await inWorld(async (c) => {
    const draft = await anEarlierUnpaidSale(c)
    const { log, via, values, stop } = recorded()
    const placed = await place.place(draft.checkout_id, NO_WORLD).finally(stop)
    const spans = spansOf(log, via)
    const cancel = log.findIndex((sql, at) => CANCELS(draft.earlier_id)(sql, values[at]!))
    const write = log.findIndex(INSERTS_ORDER)
    assert.ok(cancel >= 0, 'the earlier order was not cancelled')
    const written = spanHolding(spans, via, write)
    assert.ok(written, 'the new order was written outside a transaction')
    assert.equal(
      spanHolding(spans, via, cancel),
      written,
      'the earlier order was cancelled in another transaction than the one that wrote the new order'
    )
    assert.equal(written.ended, 'COMMIT')
    const after = await standing(c, draft.earlier_id, draft.person.id, draft.provider_ref)
    assert.ok(after?.cancelled_at, 'the earlier order is not cancelled')
    assert.equal(after?.intent_order_id, placed.order.id, 'the intent does not name the new order')
  })
})

test('a sale that fails after it cancelled the earlier unpaid order leaves that order, its reservation and the intent as they were', async () => {
  await inWorld(async (c) => {
    const draft = await anEarlierUnpaidSale(c)
    const before = await standing(c, draft.earlier_id, draft.person.id, draft.provider_ref)
    let cancelled = false
    const hook = atStatement(
      (sql, _state, params) => {
        if (CANCELS(draft.earlier_id)(sql, params)) cancelled = true
        else if (
          cancelled &&
          /\bUPDATE\s+payments\.intents\b/i.test(sql) &&
          params.some(
            (p) => typeof p === 'string' && p !== draft.intent_id && p !== draft.earlier_id
          )
        ) {
          return 'before'
        }
        return null
      },
      async () => {
        throw new Error('the placement stops after the cancel')
      }
    )
    await assert
      .rejects(() => place.place(draft.checkout_id, NO_WORLD), /stops after the cancel/)
      .finally(hook.stop)
    assert.equal(hook.ran(), 'before', 'the placement never attached the intent to a new order')
    assert.deepEqual(
      await standing(c, draft.earlier_id, draft.person.id, draft.provider_ref),
      before,
      'the failed placement changed the earlier order, its credit, the balance or the intent'
    )
    assert.deepEqual(await ordersOf(c, draft.person.id), [draft.earlier_id])
  })
})

const LOCKS_ORDER = (earlier_id: string) => (sql: string, params: unknown[]) =>
  /\borders\.orders\b/i.test(sql) &&
  /\bFOR\s+UPDATE\b/i.test(sql) &&
  !WRITES(sql) &&
  params.includes(earlier_id)

test('a sale that replaces an earlier unpaid order locks the checkout, then the earlier order FOR UPDATE before its cancel, then the balance, then the fulfillment', async () => {
  await inWorld(async (c) => {
    const draft = await anEarlierUnpaidSale(c)
    const { log, via, values, stop } = recorded()
    await place.place(draft.checkout_id, NO_WORLD).finally(stop)
    const span = spanHolding(spansOf(log, via), via, log.findIndex(INSERTS_ORDER))
    assert.ok(span, 'the new order was written outside a transaction')
    const first = (matches: (sql: string, params: unknown[]) => boolean) =>
      inside(log, span).find((at) => matches(log[at]!, values[at]!)) ?? -1
    const checkout = first((sql) => LOCKS_CHECKOUT_FOR_UPDATE(sql))
    const earlier = first(LOCKS_ORDER(draft.earlier_id))
    const cancel = first(CANCELS(draft.earlier_id))
    const balance = first(
      (sql, params) => locksRow(sql, 'auth.users') && params.includes(draft.person.id)
    )
    const fulfillment = first(
      (sql, params) =>
        locksRow(sql, 'fulfillments.fulfillments') && params.includes(draft.fulfillment_id)
    )
    assert.ok(cancel >= 0, 'the placement did not cancel the earlier order')
    assert.ok(balance >= 0, 'the placement did not lock the balance')
    assert.ok(fulfillment >= 0, 'the placement did not lock the fulfillment')
    assert.ok(checkout >= 0, 'the placement took no lock on the checkout')
    assert.ok(earlier >= 0, 'the placement did not read the earlier order FOR UPDATE')
    assert.ok(checkout < earlier, 'the earlier order was locked before the checkout')
    assert.ok(earlier < cancel, 'the earlier order was cancelled before it was locked')
    assert.ok(cancel < balance, 'the balance was locked before the earlier order was cancelled')
    assert.ok(balance < fulfillment, 'the fulfillment was locked before the balance')
  })
})

test('an earlier order whose intent reads succeeded after its lock refuses the placement with 409, and the order and its reservation stand', async () => {
  await inWorld(async (c) => {
    const draft = await anEarlierUnpaidSale(c)
    const before = await standing(c, draft.earlier_id, draft.person.id, draft.provider_ref)
    const hook = atStatement(
      (sql, _state, params) => (LOCKS_ORDER(draft.earlier_id)(sql, params) ? 'after' : null),
      async () => {
        await c.query(`UPDATE payments.intents SET status = 'succeeded' WHERE id = $1`, [
          draft.intent_id,
        ])
      }
    )
    await assert
      .rejects(
        () => place.place(draft.checkout_id, NO_WORLD),
        (e: unknown) => kindOf(e) === 'conflict'
      )
      .finally(hook.stop)
    assert.equal(hook.ran(), 'after', 'the placement never read the earlier order FOR UPDATE')
    assert.deepEqual(
      await standing(c, draft.earlier_id, draft.person.id, draft.provider_ref),
      before,
      'the refused placement changed the earlier order, its credit, the balance or the intent'
    )
  })
})

test('the cancel of the earlier order, the detach of the intent and the new order run in the placement transaction, with no transaction of their own inside it', async () => {
  await inWorld(async (c) => {
    const draft = await anEarlierUnpaidSale(c)
    const { log, via, values, stop } = recorded()
    await place.place(draft.checkout_id, NO_WORLD).finally(stop)
    const spans = spansOf(log, via)
    const span = spanHolding(spans, via, log.findIndex(INSERTS_ORDER))
    assert.ok(span, 'the new order was written outside a transaction')
    const nested = log
      .map((sql, at) => ({ sql, at }))
      .filter(({ sql, at }) => at > span.from && at < span.to && (BEGIN.test(sql) || END.test(sql)))
    assert.deepEqual(
      nested.map(({ sql, at }) => `${via[at]}: ${quoted(sql)}`),
      [],
      'a transaction opened or ended inside the placement transaction'
    )
    const cancel = log.findIndex((sql, at) => CANCELS(draft.earlier_id)(sql, values[at]!))
    const detach = log.findIndex(
      (sql, at) =>
        /\bUPDATE\s+payments\.intents\b/i.test(sql) &&
        values[at]!.includes(null) &&
        values[at]!.includes(draft.intent_id)
    )
    assert.ok(cancel >= 0, 'the earlier order was not cancelled')
    assert.ok(detach >= 0, 'the intent was not detached from the earlier order')
    assert.equal(spanHolding(spans, via, cancel), span, 'the cancel ran outside the placement')
    assert.equal(spanHolding(spans, via, detach), span, 'the detach ran outside the placement')
  })
})

test('a sale that replaces an earlier unpaid order which reserved the whole balance reserves the released credit, charges its total less that credit, and leaves the balance its reservation leaves', async () => {
  await inWorld(async (c) => {
    const draft = await anEarlierUnpaidSale(c)
    assert.deepEqual(await reservedBy(c, draft.earlier_id), [{ type: 'Reserve', amount: FUNDS }])
    const left = await fundsOf(c, draft.person.id)
    const priced = await priceAfterRelease(c, draft, FUNDS)
    assert.equal(priced.credit, FUNDS, 'the new basket costs no more than the released credit')
    assert.equal(cents(priced.card), cents(priced.total - FUNDS))
    const { world, authorized } = cardWorld()
    const placed = await place.place(draft.checkout_id, world)
    const totals = await totalsOf(c, placed.order.id)
    assert.equal(totals.funds, FUNDS, 'the order did not reserve the released credit')
    assert.equal(totals.card, priced.card, 'the card amount is not the total less the credit')
    assert.equal(totals.total, priced.total)
    assert.deepEqual(await reservedBy(c, placed.order.id), [{ type: 'Reserve', amount: FUNDS }])
    assert.equal(await fundsOf(c, draft.person.id), left + FUNDS - FUNDS)
    assert.deepEqual(authorized, [
      { payment_intent_id: draft.provider_ref, cents: cents(priced.card) },
    ])
  })
})

test('a sale whose released credit covers it in full has no card part, leaves the intent with no order and asks the card processor for nothing', async () => {
  await inWorld(async (c) => {
    const product = await aProduct(c)
    const one = await aPlaceableSale(c, { method: 'CARD', product })
    const quote = await pricing.priceCheckout(one.checkout_id, c)
    assert.equal(quote.direction, 'sale')
    const balance = quote.direction === 'sale' ? Number(quote.order_total) : 0
    await c.query(`UPDATE auth.users SET dorado_funds = $2 WHERE id = $1`, [one.person.id, balance])
    const draft = await anEarlierUnpaidSale(c, { person: one.person, product, earlier: 3 })
    assert.deepEqual(await reservedBy(c, draft.earlier_id), [{ type: 'Reserve', amount: balance }])
    const left = await fundsOf(c, draft.person.id)
    const priced = await priceAfterRelease(c, draft, balance)
    assert.equal(priced.card, 0, 'the released credit does not cover the new basket')
    const { world, authorized } = cardWorld()
    const placed = await place.place(draft.checkout_id, world)
    const totals = await totalsOf(c, placed.order.id)
    assert.equal(totals.card, 0, 'the order has a card part')
    assert.equal(totals.funds, priced.total)
    assert.equal(await intentOrderOf(c, draft.intent_id), null, 'the intent names an order')
    assert.deepEqual(authorized, [], 'the card processor was asked after the commit')
    assert.equal(cents(await fundsOf(c, draft.person.id)), cents(left + balance - priced.total))
  })
})

test('a sale the balance covers without a release leaves the earlier unpaid order, its reservation and the intent untouched', async () => {
  await inWorld(async (c) => {
    const draft = await anEarlierUnpaidSale(c)
    await c.query(`UPDATE auth.users SET dorado_funds = 10000000 WHERE id = $1`, [draft.person.id])
    const before = await standing(c, draft.earlier_id, draft.person.id, draft.provider_ref)
    const { world, authorized } = cardWorld()
    const placed = await place.place(draft.checkout_id, world)
    const after = await standing(c, draft.earlier_id, draft.person.id, draft.provider_ref)
    assert.equal(after?.cancelled_at, before?.cancelled_at, 'the earlier order was cancelled')
    assert.deepEqual(after?.ledger, before?.ledger, 'the earlier reservation changed')
    assert.equal(after?.intent_order_id, draft.earlier_id, 'the intent left the earlier order')
    assert.equal((await totalsOf(c, placed.order.id)).card, 0, 'the order has a card part')
    assert.deepEqual(authorized, [])
  })
})

test('a sale that replaces an earlier order sends BEGIN first, then the checkout FOR UPDATE, then every statement up to its COMMIT on that connection', async () => {
  await inWorld(async (c) => {
    const draft = await anEarlierUnpaidSale(c)
    const { log, via, values, stop } = recorded()
    await place.place(draft.checkout_id, NO_WORLD).finally(stop)
    assertPlacementLocksFirst(log, via, values, draft.checkout_id)
  })
})
