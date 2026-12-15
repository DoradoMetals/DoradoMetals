import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { mockSessions, restoreSessions, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import {
  aProduct,
  aShipment,
  aUser,
  anOrder,
  fulfillmentMethodId,
} from '#shared/testing/builders/index.ts'
import {
  assertMailHoldsTheReference,
  assertNumberShowsTheDifference,
  type OrderIdentity,
} from '#shared/testing/order-reference.ts'
import * as fulfillments from '#db/fulfillments/repo.ts'
import * as pickupsRepo from '#db/fulfillments/pickups/repo.ts'
import * as directsRepo from '#db/fulfillments/directs/repo.ts'
import * as shipmentsRepo from '#db/shipping/shipments/repo.ts'
import * as emails from '#documents/emails/service.ts'
import * as inputs from '#documents/pdfs/order-inputs.ts'
import { closeBrowser } from '#documents/pdfs/render/puppeteer.ts'
import { buildInvoiceHtml } from '#documents/pdfs/render/documents/invoice.ts'
import { buildPackingListHtml } from '#documents/pdfs/render/documents/shipment-manifest.ts'
import type { BuiltOrder } from '#shared/testing/builders/orders.ts'
import type { Transport } from '#providers/resend/index.ts'

type Message = Parameters<Transport['sendMail']>[0]

process.env.FRONTEND_URL ??= 'https://example.test'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await closeBrowser()
  await pool.end()
})

const LOCK = [LOCKS.ORDERS, LOCKS.FULFILLMENTS, LOCKS.USERS]

function recorder(): Transport & { sent: Message[] } {
  const sent: Message[] = []
  return {
    sent,
    sendMail: async (message: Message) => {
      sent.push(message)
      return { messageId: '<recorded@test>' }
    },
  }
}

async function doorIdentity(order: BuiltOrder): Promise<OrderIdentity> {
  const res = await asAdmin(TEST_ACTOR, () => request(app).get(`/api/orders/${order.id}`))
  assert.equal(res.status, 200, res.text)
  const prefix = order.direction === 'sale' ? 'SO' : 'PO'
  assert.equal(res.body.reference, `${prefix}-${order.number}`, 'the order door changed its form')
  assertNumberShowsTheDifference(order.number)
  return { reference: res.body.reference, number: order.number }
}

async function recordedSubjects(c: PoolClient, order_id: string): Promise<string[]> {
  const { rows } = await query<{ subject: string }>(
    `SELECT subject FROM media.emails WHERE order_id = $1`,
    [order_id],
    c
  )
  return rows.map((row) => row.subject).sort()
}

async function aBooking(c: PoolClient, order_id: string, type: string): Promise<void> {
  const method_id = await fulfillmentMethodId(c, type, 'purchase')
  const made = await fulfillments.create(order_id, method_id, 'PENDING', c)
  assert.ok(made?.id, 'no fulfillment was created')
  const { rows } = await query<{ at: string }>(
    `SELECT (((now() AT TIME ZONE 'America/Chicago')::date + 1) + time '12:00')
              AT TIME ZONE 'America/Chicago' AS at`,
    [],
    c
  )
  const start_time = new Date(rows[0]!.at).toISOString()
  if (type === 'PICKUP') {
    await pickupsRepo.create({ fulfillment_id: made.id, start_time }, c)
  } else {
    await directsRepo.create({ fulfillment_id: made.id, start_time, is_appointment: true }, c)
  }
}

async function aFreeNumber(c: PoolClient, from: number, to: number): Promise<number> {
  const { rows } = await query<{ number: number }>(
    `SELECT g AS number FROM generate_series($1::int, $2::int) g
      WHERE NOT EXISTS (SELECT 1 FROM orders.orders x WHERE x.number = g)
      ORDER BY g LIMIT 1`,
    [from, to],
    c
  )
  assert.ok(rows[0], `no order number is free between ${from} and ${to}`)
  return rows[0].number
}

async function renumbered(c: PoolClient, order: BuiltOrder, number: number): Promise<BuiltOrder> {
  await query(`UPDATE orders.orders SET number = $2 WHERE id = $1`, [order.id, number], c)
  return { ...order, number }
}

const aShortNumber = (c: PoolClient): Promise<number> => aFreeNumber(c, 1000, 9999)

const aPurchase = async (c: PoolClient): Promise<BuiltOrder> =>
  renumbered(
    c,
    await anOrder(c, await aUser(c), { direction: 'purchase' })
      .withLots(1)
      .withTotals({ total: 12480.36, base_total: 12730.36, payout_fee: 250 }),
    await aShortNumber(c)
  )

const aSale = async (c: PoolClient): Promise<BuiltOrder> => {
  const product = await aProduct(c, { metal_id: 'Gold', content: 1 })
  return renumbered(
    c,
    await anOrder(c, await aUser(c), { direction: 'sale' })
      .withLines({
        metal_id: 'Gold',
        bullion_id: product.id,
        content: 1,
        premium: 1.05,
        quantity: 2,
      })
      .withSpots({ bid: 100, ask: 200 })
      .withTotals({ items: 420, total: 420 }),
    await aShortNumber(c)
  )
}

async function inTransit(c: PoolClient, order: BuiltOrder): Promise<void> {
  const shipment = await aShipment(c, order)
  await shipmentsRepo.update(shipment.id, { shipping_status: 'In transit' }, c)
}

async function delivered(c: PoolClient, order: BuiltOrder): Promise<void> {
  const shipment = await aShipment(c, order)
  await shipmentsRepo.update(
    shipment.id,
    { delivered_at: new Date().toISOString(), shipping_status: 'Delivered' },
    c
  )
}

type MailCase = {
  name: string
  build: (c: PoolClient) => Promise<BuiltOrder>
  prepare?: (c: PoolClient, order: BuiltOrder) => Promise<void>
  send: (c: PoolClient, order: BuiltOrder, transport: Transport) => Promise<void>
  filenames?: (reference: string) => string[]
  body?: boolean
  bodyNamesNoOrder?: boolean
}

const PDF = Buffer.from('%PDF-1.4 placeholder document')

const PURCHASE_MAILS: MailCase[] = [
  {
    name: 'confirmation',
    build: aPurchase,
    send: (c, o, t) => emails.sendOrderReceived(o.id, t, c),
    filenames: (reference) => [`${reference}_packing_list.pdf`],
  },
  {
    name: 'packing list mail',
    bodyNamesNoOrder: true,
    build: aPurchase,
    send: (c, o, t) => emails.sendDocument(o.id, 'Packing List', PDF, null, 'document_sent', t, c),
    filenames: () => ['packing_list.pdf'],
  },
  {
    name: 'pricing notice',
    bodyNamesNoOrder: true,
    build: aPurchase,
    send: async (c, o, t) => emails.sendPricedEmail(await inputs.invoiceInputs(o.id, c), t, c),
    filenames: () => ['invoice.pdf'],
  },
  {
    name: 'shipment sent',
    bodyNamesNoOrder: true,
    build: aPurchase,
    prepare: inTransit,
    send: (c, o, t) => emails.sendShipmentSent(o.id, t, c),
  },
  {
    name: 'shipment received',
    bodyNamesNoOrder: true,
    build: aPurchase,
    prepare: delivered,
    send: (c, o, t) => emails.sendShipmentReceived(o.id, t, c),
  },
  {
    name: 'pickup booked',
    bodyNamesNoOrder: true,
    build: aPurchase,
    prepare: (c, o) => aBooking(c, o.id, 'PICKUP'),
    send: (c, o, t) => emails.sendPickupBooked(o.id, t, c),
  },
  {
    name: 'pickup complete',
    bodyNamesNoOrder: true,
    build: aPurchase,
    prepare: (c, o) => aBooking(c, o.id, 'PICKUP'),
    send: (c, o, t) => emails.sendPickupComplete(o.id, t, c),
  },
  {
    name: 'appointment booked',
    bodyNamesNoOrder: true,
    build: aPurchase,
    prepare: (c, o) => aBooking(c, o.id, 'APPOINTMENT'),
    send: (c, o, t) => emails.sendAppointmentBooked(o.id, t, c),
  },
  {
    name: 'appointment reminder',
    bodyNamesNoOrder: true,
    build: aPurchase,
    prepare: (c, o) => aBooking(c, o.id, 'APPOINTMENT'),
    send: (c, o, t) => emails.sendAppointmentTomorrow(o.id, t, c),
  },
  {
    name: 'payout notice',
    bodyNamesNoOrder: true,
    build: aPurchase,
    send: (c, o, t) => emails.sendPayoutSent(o.id, t, c),
  },
]

const SALE_MAILS: MailCase[] = [
  {
    name: 'confirmation',
    build: aSale,
    send: (c, o, t) => emails.sendOrderReceived(o.id, t, c),
    filenames: (reference) => [`${reference}_invoice.pdf`],
  },
  {
    name: 'invoice mail',
    bodyNamesNoOrder: true,
    build: aSale,
    send: (c, o, t) => emails.sendDocument(o.id, 'Invoice', PDF, null, 'document_sent', t, c),
    filenames: () => ['invoice.pdf'],
  },
  {
    name: 'shipment sent',
    bodyNamesNoOrder: true,
    build: aSale,
    prepare: inTransit,
    send: (c, o, t) => emails.sendShipmentSent(o.id, t, c),
  },
  {
    name: 'shipment received',
    bodyNamesNoOrder: true,
    build: aSale,
    prepare: delivered,
    send: (c, o, t) => emails.sendShipmentReceived(o.id, t, c),
  },
  {
    name: "refiner's copy",
    build: aSale,
    send: async (c, o, t) =>
      emails.sendSalesOrderToSupplier(
        await inputs.invoiceInputs(o.id, c),
        'refiner@example.test',
        t,
        c
      ),
    filenames: (reference) => [`${reference}_invoice.pdf`],
    body: true,
  },
]

for (const [direction, mails] of [
  ['purchase', PURCHASE_MAILS],
  ['sale', SALE_MAILS],
] as const) {
  for (const mail of mails) {
    test(`a ${direction} order's ${mail.name} carries the reference the order door returns`, async () => {
      await inPinnedTransaction(
        async (c: PoolClient) => {
          const order = await mail.build(c)
          await mail.prepare?.(c, order)
          const identity = await doorIdentity(order)

          const t = recorder()
          await mail.send(c, order, t)

          assert.equal(t.sent.length, 1, `${mail.name} sent ${t.sent.length} messages, not one`)
          assertMailHoldsTheReference(t.sent[0]!, identity, mail.name, {
            filenames: mail.filenames?.(identity.reference) ?? [],
            body: mail.body,
          })
          assert.deepEqual(
            await recordedSubjects(c, order.id),
            [t.sent[0]!.subject],
            'the paper trail holds a different subject than the one sent'
          )
        },
        { actor: TEST_ACTOR.id, lock: LOCK }
      )
    })
  }
}

for (const [direction, mails] of [
  ['purchase', PURCHASE_MAILS],
  ['sale', SALE_MAILS],
] as const) {
  for (const mail of mails.filter((candidate) => candidate.bodyNamesNoOrder)) {
    test(`a ${direction} order's ${mail.name} body prints no order reference`, async () => {
      await inPinnedTransaction(
        async (c: PoolClient) => {
          const order = await mail.build(c)
          await mail.prepare?.(c, order)
          const { reference } = await doorIdentity(order)

          const t = recorder()
          await mail.send(c, order, t)

          assert.equal(t.sent.length, 1, `${mail.name} sent ${t.sent.length} messages, not one`)
          const { html, text } = t.sent[0]!
          assert.ok((html ?? '').length > 0, `${mail.name} has no html body`)
          assert.ok(!(html ?? '').includes(reference), `the html body prints ${reference}`)
          assert.ok(!(text ?? '').includes(reference), `the text body prints ${reference}`)
        },
        { actor: TEST_ACTOR.id, lock: LOCK }
      )
    })
  }
}

test('a purchase order with a six-digit number keeps the reference its door returns', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const number = await aFreeNumber(c, 100000, 999999)
      const order = await renumbered(c, await aPurchase(c), number)
      const res = await asAdmin(TEST_ACTOR, () => request(app).get(`/api/orders/${order.id}`))
      assert.equal(res.body.reference, `PO-${number}`)

      const t = recorder()
      await emails.sendOrderReceived(order.id, t, c)

      assert.equal(t.sent.length, 1)
      assertMailHoldsTheReference(t.sent[0]!, { reference: `PO-${number}`, number }, 'the mail', {
        filenames: [`PO-${number}_packing_list.pdf`],
      })
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test('a purchase order and a sales order with the same number each keep their own prefix', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const number = await aShortNumber(c)
      const purchase = await renumbered(c, await aPurchase(c), number)
      const sale = await renumbered(c, await aSale(c), number)

      const t = recorder()
      await inTransit(c, purchase)
      await inTransit(c, sale)
      await emails.sendShipmentSent(purchase.id, t, c)
      await emails.sendShipmentSent(sale.id, t, c)

      const subjects = t.sent.map((message) => message.subject)
      assert.equal(subjects.length, 2)
      assert.ok(subjects[0]!.includes(`PO-${number}`) && !subjects[0]!.includes(`SO-${number}`))
      assert.ok(subjects[1]!.includes(`SO-${number}`) && !subjects[1]!.includes(`PO-${number}`))
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test("a purchase order's packing list and invoice print the reference its door returns", async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const order = await aPurchase(c)
      const { reference } = await doorIdentity(order)

      const packing = buildPackingListHtml({
        ...(await inputs.packingListInputs(order.id, c)),
        package: null,
      })
      const invoice = buildInvoiceHtml(await inputs.invoiceInputs(order.id, c))

      assert.ok(packing.includes(reference), 'the packing list prints another reference')
      assert.ok(invoice.includes(reference), 'the invoice prints another reference')
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test("a sale order's invoice prints the reference its door returns", async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const order = await aSale(c)
      const { reference } = await doorIdentity(order)

      const invoice = buildInvoiceHtml(await inputs.invoiceInputs(order.id, c))

      assert.ok(invoice.includes(reference), 'the invoice prints another reference')
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})
