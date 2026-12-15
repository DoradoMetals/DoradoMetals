import { test, beforeAll, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import query from '#shared/db/query.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'

const inPinned = <T>(fn: (c: import('pg').PoolClient) => Promise<T> | T): Promise<T> =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.USERS, LOCKS.ORDERS] })

import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aHandover } from '#shared/testing/builders/index.ts'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import * as orderRead from '#orders/read.ts'
import * as place from '#orders/place.ts'
import * as orderRules from '#orders/rules.ts'
import * as usersRepo from '#db/users/repo.ts'
import * as creditService from '#transactions/credit/service.ts'
import * as paymentsWebhook from '#transactions/webhook.ts'
import * as sweeps from '#transactions/sweeps.ts'
import * as pricing from '#pricing/index.ts'
import * as emailService from '#documents/emails/service.ts'
import { closeBrowser } from '#documents/pdfs/render/puppeteer.ts'
import type { Transport } from '#providers/resend/index.ts'

type Message = Parameters<Transport['sendMail']>[0]

function recorder(): Transport & { sent: Message[] } {
  const sent: Message[] = []
  return {
    sent,
    sendMail: async (message: Message) => {
      sent.push(message)
      return { messageId: 'recorded', accepted: [message.to] }
    },
  }
}

function recordingAuthorize() {
  const authorized: { payment_intent_id: string; cents: number }[] = []
  const world: typeof place.LIVE = {
    buyLabel: async () => {},
    authorize: async (payment_intent_id: string, cents: number) => {
      authorized.push({ payment_intent_id, cents })
    },
    confirm: async () => {},
  }
  return { authorized, world }
}

const NO_SIDE_EFFECTS: typeof place.LIVE = {
  buyLabel: async () => {},
  authorize: async () => {},
  confirm: async () => {},
}

beforeAll(async () => {
  await mockSessions()
})
afterAll(async () => {
  restoreSessions()
  await closeBrowser()
})

async function seedSale(c: PoolClient): Promise<string> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO orders.orders (direction, number)
     VALUES ('sale', nextval('orders.sale_number_seq'))
     RETURNING id`,
    [],
    c
  )
  return rows[0]!.id
}

async function seedIntent(
  c: PoolClient,
  provider_ref: string,
  over: {
    status?: string
    cents?: number
    settledCents?: number
    user_id?: string | null
    order_id?: string | null
  } = {}
): Promise<void> {
  const { rows } = await query<{ id: string }>(
    `INSERT INTO payments.intents (type, status, amount_expected, user_id, order_id)
     VALUES ('order', $1, $2, $3, $4) RETURNING id`,
    [
      over.status ?? 'requires_confirmation',
      (over.cents ?? 5178) / 100,
      over.user_id ?? null,
      over.order_id ?? null,
    ],
    c
  )
  await query(
    `INSERT INTO payments.attempts (id, intent_id, provider, provider_ref, amount, status)
     VALUES ($1, $1, 'stripe', $2, $3, $4)`,
    [rows[0]!.id, provider_ref, (over.cents ?? 5178) / 100, over.status ?? 'requires_confirmation'],
    c
  )
  if ((over.settledCents ?? 0) > 0) {
    await query(
      `INSERT INTO payments.settlements (id, attempt_id, settled_amount, provider, provider_ref, settled_at)
       VALUES ($1, $1, $2, 'stripe', $3, now())`,
      [rows[0]!.id, (over.settledCents as number) / 100, provider_ref],
      c
    )
  }
}

test('payment_intent.succeeded confirms the order the intent is attached to', async () => {
  await inPinned(async (c: PoolClient) => {
    const orderId = await seedSale(c)
    const pi = `pi_p9_webhook_${Date.now()}`
    await seedIntent(c, pi, { order_id: orderId })

    let sends = 0
    const event = { id: pi, status: 'succeeded', amount: 5178, amount_received: 5178 }
    await paymentsWebhook.applyIntentEvent(event, undefined, {
      retrieve: async () => ({ id: 'unused' }),
      confirm: async () => void (sends += 1),
      retrieveIntent: async () => event,
    })

    assert.equal(sends, 1, 'a fully settled intent did not confirm its order')
  })
})

test('payment_intent.processing does NOT confirm the order', async () => {
  await inPinned(async (c: PoolClient) => {
    const orderId = await seedSale(c)
    const pi = `pi_p9_processing_${Date.now()}`
    await seedIntent(c, pi, { order_id: orderId })

    let sends = 0
    const event = { id: pi, status: 'processing', amount: 5178, amount_received: 0 }
    await paymentsWebhook.applyIntentEvent(event, undefined, {
      retrieve: async () => ({ id: 'unused' }),
      confirm: async () => void (sends += 1),
      retrieveIntent: async () => event,
    })

    assert.equal(sends, 0, 'a merely processing intent confirmed its order')
    const { rows } = await query<{ status: string }>(
      `SELECT i.status FROM payments.intents i
         JOIN payments.attempts a ON a.intent_id = i.id
        WHERE a.provider_ref = $1`,
      [pi],
      c
    )
    assert.equal(rows[0]?.status, 'processing')
  })
})

async function fixtures(c: PoolClient) {
  const { rows: pair } = await query<{ user_id: string; address_id: string }>(
    `SELECT ua.user_id, ua.address_id
       FROM places.user_addresses ua
       JOIN auth.users u ON u.id = ua.user_id
      WHERE NOT EXISTS (SELECT 1 FROM payments.intents i WHERE i.user_id = ua.user_id)
      ORDER BY ua.address_id LIMIT 1`,
    [],
    c
  )
  if (!pair.length) return null
  const { rows: product } = await query<{ id: string }>(
    `SELECT b.id FROM products.bullion b
      WHERE b.display = true LIMIT 1`,
    [],
    c
  )
  if (!product.length) return null
  return { user_id: pair[0]!.user_id, address_id: pair[0]!.address_id, product_id: product[0]!.id }
}

type Fixtures = NonNullable<Awaited<ReturnType<typeof fixtures>>>

async function primeSaleCheckout(c: PoolClient, f: Fixtures): Promise<string> {
  const {
    rows: [co],
  } = await query<{ id: string }>(
    `INSERT INTO checkout.checkouts (user_id, direction) VALUES ($1, 'sale')
     ON CONFLICT (user_id, direction) DO UPDATE SET user_id = EXCLUDED.user_id
     RETURNING id`,
    [f.user_id],
    c
  )
  await query(
    `UPDATE checkout.checkouts SET
       recipient_address_id = $2,
       payment_method_id  = (SELECT id FROM payments.methods
                              WHERE direction = 'sale' AND type = 'CARD' LIMIT 1)
     WHERE id = $1`,
    [co!.id, f.address_id],
    c
  )
  const {
    rows: [svc],
  } = await query<{ id: string }>(
    `SELECT id FROM shipping.services WHERE carrier_id IS NULL AND code = 'STANDARD' LIMIT 1`,
    [],
    c
  )
  await aHandover(c, co!.id, {
    direction: 'sale',
    method: 'DROPSHIP',
    choices: { shipment: { carrier_service_id: svc!.id } },
  })
  await query(`UPDATE auth.users SET dorado_funds = 0 WHERE id = $1`, [f.user_id], c)
  await query(
    `DELETE FROM inventory.lots li USING checkout.lots cl
      WHERE cl.lot_id = li.id AND cl.checkout_id = $1`,
    [co!.id],
    c
  )
  await query(
    `WITH lot AS (
       INSERT INTO inventory.lots
              (bullion_id, metal_id, pre_melt, post_melt, purity, content_snapshot, unit, quantity)
       SELECT b.id, b.metal_id, b.gross, NULL, b.purity, b.content, 't oz', 1
         FROM products.bullion b WHERE b.id = $2
       RETURNING id
     )
     INSERT INTO checkout.lots (checkout_id, lot_id) SELECT $1, lot.id FROM lot`,
    [co!.id, f.product_id],
    c
  )
  return co!.id
}

async function pricedCents(checkout_id: string) {
  const quote = await pricing.priceCheckout(checkout_id)
  assert.equal(quote.direction, 'sale', 'the fixture primed a sale checkout')
  return Math.round((quote.direction === 'sale' ? quote.post_charges_amount : 0) * 100)
}

const kindOf = (err: unknown) => (err as { kind?: string }).kind

test('an order with a charge refuses to exist without a payment intent', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'the test db has no intent-free user+address+product to price against')
    const checkout_id = await primeSaleCheckout(c, f)
    await assert.rejects(
      () => place.place(checkout_id),
      (e: unknown) =>
        kindOf(e) === 'invalid' && /no open payment intent/.test(String((e as Error).message))
    )
  })
})

test("another customer's intent cannot be named, so the order refuses", async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    await seedIntent(c, `pi_p9_theirs_${Date.now()}`, { cents: 999999, user_id: null })
    await assert.rejects(
      () => place.place(checkout_id),
      (e: unknown) => kindOf(e) === 'invalid'
    )
  })
})

test('a SETTLED intent already attached to an order refuses a second one', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    const paid = await seedSale(c)
    await seedIntent(c, `pi_p9_attached_${Date.now()}`, {
      status: 'succeeded',
      cents: 999999,
      settledCents: 999999,
      user_id: f.user_id,
      order_id: paid,
    })
    const before = await orderRead.view(paid, c)
    await assert.rejects(
      () => place.place(checkout_id),
      (e: unknown) => kindOf(e) === 'conflict'
    )
    const after = await orderRead.view(paid, c)
    assert.equal(after?.state, before?.state, 'the paid order was touched by the refused retry')
    assert.equal(after?.order.cancelled_at, null)
  })
})

test('an unsettled sale is cancelled by fact, whatever its label says', async () => {
  await inPinned(async (c: PoolClient) => {
    const id = await seedSale(c)
    const result = await sweeps.cancelPendingSale(id, c)
    assert.equal(result.order_id, id)
    const { rows } = await query<{ cancelled_at: string | null }>(
      `SELECT cancelled_at FROM orders.orders WHERE id = $1`,
      [id],
      c
    )
    assert.ok(rows[0]?.cancelled_at, 'cancelPendingSale did not stamp cancelled_at')
  })
})

test('a paid-but-orderless intent is honoured: the order is created already Preparing', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    const cents = await pricedCents(checkout_id)
    assert.ok(cents > 0, 'the fixture order priced to zero, which defeats this test')
    const pi = `pi_p9_repair_${Date.now()}`
    await seedIntent(c, pi, {
      status: 'succeeded',
      cents,
      settledCents: cents,
      user_id: f.user_id,
    })

    const order = await place.place(checkout_id, NO_SIDE_EFFECTS)
    assert.ok(order, 'no order came back')
    assert.equal(order.state, 'Preparing', 'a PAID order was born awaiting payment')

    const { rows: attached } = await query<{ order_id: string | null }>(
      `SELECT i.order_id FROM payments.intents i
         JOIN payments.attempts a ON a.intent_id = i.id
        WHERE a.provider_ref = $1`,
      [pi],
      c
    )
    assert.equal(attached[0]?.order_id, order.order.id)
  })
})

test('a processing intent with no order is attached without an authorize call, and the order comes back', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    const cents = await pricedCents(checkout_id)
    assert.ok(cents > 0, 'the fixture order priced to zero, which defeats this test')
    const pi = `pi_p9_processing_place_${Date.now()}`
    await seedIntent(c, pi, { status: 'processing', cents, user_id: f.user_id })

    const { authorized, world } = recordingAuthorize()
    const placed = await place.place(checkout_id, world)

    assert.deepEqual(authorized, [], 'a processing intent was sent an amount change')
    assert.ok(placed.order.id, 'no order came back')
    const { rows } = await query<{ order_id: string | null }>(
      `SELECT i.order_id FROM payments.intents i
         JOIN payments.attempts a ON a.intent_id = i.id
        WHERE a.provider_ref = $1`,
      [pi],
      c
    )
    assert.equal(rows[0]?.order_id, placed.order.id, 'the intent was not attached to the order')
  })
})

test('a succeeded intent with no order is attached without an authorize call', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    const cents = await pricedCents(checkout_id)
    assert.ok(cents > 0, 'the fixture order priced to zero, which defeats this test')
    const pi = `pi_p9_succeeded_place_${Date.now()}`
    await seedIntent(c, pi, { status: 'succeeded', cents, settledCents: cents, user_id: f.user_id })

    const { authorized, world } = recordingAuthorize()
    const placed = await place.place(checkout_id, world)

    assert.deepEqual(authorized, [], 'a succeeded intent was sent an amount change')
    assert.equal(placed.state, 'Preparing', 'a paid order was born awaiting payment')
  })
})

test('an open intent stored at another amount is sent one authorize call with its id and the cents of the cart', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    const cents = await pricedCents(checkout_id)
    assert.ok(cents > 0, 'the fixture order priced to zero, which defeats this test')
    const pi = `pi_p9_open_place_${Date.now()}`
    await seedIntent(c, pi, {
      status: 'requires_payment_method',
      cents: cents + 12345,
      user_id: f.user_id,
    })

    const { authorized, world } = recordingAuthorize()
    const placed = await place.place(checkout_id, world)

    assert.deepEqual(authorized, [{ payment_intent_id: pi, cents }])
    assert.equal(placed.state, 'Awaiting Payment')
  })
})

test('a paid intent at a DIFFERENT price than the cart is refused, naming support', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    const cents = await pricedCents(checkout_id)
    await seedIntent(c, `pi_p9_stale_${Date.now()}`, {
      status: 'succeeded',
      cents: cents + 12345,
      settledCents: cents + 12345,
      user_id: f.user_id,
    })
    await assert.rejects(
      () => place.place(checkout_id),
      (e: unknown) => kindOf(e) === 'conflict' && /support/.test(String((e as Error).message))
    )
  })
})

test('an order fully covered by credit is born Preparing, with no intent attached', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    await query(`UPDATE auth.users SET dorado_funds = 10000000 WHERE id = $1`, [f.user_id], c)

    const order = await place.place(checkout_id, NO_SIDE_EFFECTS)
    assert.ok(order, 'no order came back')
    assert.equal(order.state, 'Preparing', 'a fully-paid order was born awaiting payment')
    assert.ok(Number(order.totals?.funds) > 0, "the customer's credit was not applied to the order")
    assert.equal(order.totals?.used_funds, true)
  })
})

test('a placed sale has its spots locked, with one lock event per frozen metal', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    await query(`UPDATE auth.users SET dorado_funds = 10000000 WHERE id = $1`, [f.user_id], c)

    const order = await place.place(checkout_id, NO_SIDE_EFFECTS)
    assert.ok(order, 'no order came back')
    assert.equal(order.order.spots_locked, true, 'a placed sale prices its lines at the live ask')

    const { rows } = await query<{ frozen: number; locks: number }>(
      `SELECT (SELECT count(*)::int FROM orders.spots WHERE order_id = $1) AS frozen,
              (SELECT count(*)::int FROM orders.spot_locks
                WHERE order_id = $1 AND action = 'lock') AS locks`,
      [order.order.id],
      c
    )
    assert.ok(rows[0]!.frozen > 0)
    assert.equal(rows[0]!.locks, rows[0]!.frozen, 'the lock was not recorded per metal')
  })
})

test('placing a sale empties the checkout row it came from', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    await query(`UPDATE auth.users SET dorado_funds = 10000000 WHERE id = $1`, [f.user_id], c)
    await place.place(checkout_id, NO_SIDE_EFFECTS)

    const { rows } = await query<{
      recipient_address_id: string | null
      payment_method_id: string | null
    }>(
      `SELECT recipient_address_id, payment_method_id FROM checkout.checkouts WHERE id = $1`,
      [checkout_id],
      c
    )
    assert.equal(rows[0]?.recipient_address_id, null)
    assert.equal(rows[0]?.payment_method_id, null)
  })
})

test('a sale paid entirely by credit sends its confirmation at placement', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    await query(`UPDATE auth.users SET dorado_funds = 10000000 WHERE id = $1`, [f.user_id], c)
    const t = recorder()
    const world: typeof place.LIVE = {
      buyLabel: async () => {},
      authorize: async () => {},
      confirm: (order_id) => emailService.sendOrderPlacedConfirmation(order_id, t),
    }

    const placed = await place.place(checkout_id, world)

    assert.equal(placed.state, 'Preparing')
    assert.equal(t.sent.length, 1, 'expected the confirmation to go out at placement')
    const [msg] = t.sent
    assert.match(String(msg.subject), /We've got your order/)
    assert.ok(
      (msg.html ?? '').includes('preparing your order for shipment'),
      'the sale template did not render'
    )
    assert.ok(msg.attachments, 'the confirmation carries no attachments at all')
    assert.equal(msg.attachments.length, 1)
    const [pdf] = msg.attachments
    assert.equal(placed.reference, `SO-${placed.order.number}`)
    assert.equal(pdf.filename, `${placed.reference}_invoice.pdf`)
    assert.ok(String(msg.subject).includes(placed.reference), 'the subject names another reference')
  })
})

test('a sale paid by card waits for the webhook before it confirms', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    const cents = await pricedCents(checkout_id)
    assert.ok(cents > 0, 'the fixture order priced to zero, which defeats this test')
    const pi = `pi_p9_confirm_${Date.now()}`
    await seedIntent(c, pi, { cents, user_id: f.user_id })

    const t = recorder()
    const world: typeof place.LIVE = {
      buyLabel: async () => {},
      authorize: async () => {},
      confirm: (order_id) => emailService.sendOrderPlacedConfirmation(order_id, t),
    }

    const placed = await place.place(checkout_id, world)
    assert.equal(placed.state, 'Awaiting Payment')
    assert.equal(t.sent.length, 0, 'the confirmation went out before the card was even charged')

    const event = { id: pi, status: 'succeeded', amount: cents, amount_received: cents }
    const webhookWorld: typeof paymentsWebhook.LIVE = {
      retrieve: async () => ({ id: 'unused' }),
      confirm: (order_id) => emailService.sendOrderPlacedConfirmation(order_id, t),
      retrieveIntent: async () => event,
    }
    await paymentsWebhook.applyIntentEvent(event, undefined, webhookWorld)

    assert.equal((await orderRead.view(placed.order.id, c))?.state, 'Preparing')
    assert.equal(t.sent.length, 1, 'expected the confirmation once the webhook landed')
    const [msg] = t.sent
    assert.match(String(msg.subject), /We've got your order/)
    assert.ok(
      (msg.html ?? '').includes('preparing your order for shipment'),
      'the sale template did not render'
    )
    assert.ok(msg.attachments, 'the confirmation carries no attachments at all')
    assert.equal(msg.attachments.length, 1)
    const [pdf] = msg.attachments
    assert.equal(placed.reference, `SO-${placed.order.number}`)
    assert.equal(pdf.filename, `${placed.reference}_invoice.pdf`)
    assert.ok(String(msg.subject).includes(placed.reference), 'the subject names another reference')
  })
})

test('a balance spent between pricing and placement is refused, not charged twice', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    await query(`UPDATE auth.users SET dorado_funds = 10000000 WHERE id = $1`, [f.user_id], c)

    const quote = await pricing.priceCheckout(checkout_id, c)
    assert.equal(quote.direction, 'sale')
    assert.ok(quote.pre_charges_amount > 0, 'the quote applied no credit, so this proves nothing')

    await query(`UPDATE auth.users SET dorado_funds = 0 WHERE id = $1`, [f.user_id], c)

    const locked = await usersRepo.balanceForUpdate(f.user_id, c)
    assert.throws(
      () => orderRules.assertCreditCovers(locked, quote.pre_charges_amount),
      (err: unknown) => kindOf(err) === 'conflict' && /no longer covers/.test(String(err)),
      'the placement would have charged a balance that is no longer there'
    )

    await assert.rejects(
      () => creditService.removeFunds(f.user_id, quote.pre_charges_amount, c),
      /cannot go below zero/,
      'the second guard would have let the balance go negative'
    )
    const after = await usersRepo.balanceForUpdate(f.user_id, c)
    assert.equal(Number(after ?? 0), 0, 'the refused placement still moved the balance')
  })
})

test('the credit a sale applies is held against the order, not spent into thin air', async () => {
  await inPinned(async (c: PoolClient) => {
    const f = await fixtures(c)
    assert.ok(f, 'no fixtures')
    const checkout_id = await primeSaleCheckout(c, f)
    await query(`UPDATE auth.users SET dorado_funds = 10000000 WHERE id = $1`, [f.user_id], c)

    const order = await place.place(checkout_id, NO_SIDE_EFFECTS)
    assert.ok(order, 'no order came back')

    const { rows } = await query<{ type: string; amount: number }>(
      `SELECT type, amount FROM payments.ledger WHERE order_id = $1`,
      [order.order.id],
      c
    )
    assert.equal(rows.length, 1, 'the credit moved with nothing recording why (finding 28)')
    assert.equal(
      rows[0]!.type,
      'Debit',
      'an order that settled at placement still holds its credit in reserve'
    )
    assert.equal(Number(rows[0]!.amount), Number(order.totals?.funds))
  })
})
