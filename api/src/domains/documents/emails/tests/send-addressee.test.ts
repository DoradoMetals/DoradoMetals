import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import type { PoolClient } from 'pg'
import pool from '#pool'
import query from '#shared/db/query.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aShipment, aTag, anOrder, fulfillmentMethodId } from '#shared/testing/builders/index.ts'
import { MISSING, customerFor, heldFor, settle, type Holder } from '#shared/testing/no-addressee.ts'
import * as fulfillments from '#db/fulfillments/repo.ts'
import * as pickupsRepo from '#db/fulfillments/pickups/repo.ts'
import * as directsRepo from '#db/fulfillments/directs/repo.ts'
import * as shipmentsRepo from '#db/shipping/shipments/repo.ts'
import * as emails from '#documents/emails/service.ts'
import * as inputs from '#documents/pdfs/order-inputs.ts'
import { closeBrowser } from '#documents/pdfs/render/puppeteer.ts'
import { DomainError, statusOfDomainError } from '#shared/errors.ts'
import type { BuiltOrder } from '#shared/testing/builders/orders.ts'
import type { EmailKind } from '@dorado/contracts'
import type { Transport } from '#providers/resend/index.ts'

type Message = Parameters<Transport['sendMail']>[0]

process.env.FRONTEND_URL ??= 'https://example.test'

afterAll(async () => {
  await closeBrowser()
  await pool.end()
})

const inOrders = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.ORDERS, LOCKS.FULFILLMENTS, LOCKS.USERS],
  })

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

const PDF = Buffer.from('%PDF-1.4 placeholder document')

const aPurchase = async (c: PoolClient, who: Holder): Promise<BuiltOrder> => {
  const order = await anOrder(c, await customerFor(c, who), { direction: 'purchase' })
    .withLots(1)
    .withTotals({ total: 12480.36, base_total: 12730.36, payout_fee: 250 })
  await settle(c, order.id, who)
  return order
}

const refusedFor = (order: BuiltOrder) => (err: unknown) => {
  assert.ok(err instanceof DomainError, `${String(err)} is not a domain error`)
  assert.equal(statusOfDomainError(err), 422)
  assert.ok(
    err.message.includes(order.id) || err.message.includes(`PO-${order.number}`),
    `the message does not name the order: ${err.message}`
  )
  return true
}

const filed = async (c: PoolClient, order_id: string) =>
  (
    await query<{ kind: string; status: string; to_address: string; pdf_id: string | null }>(
      `SELECT kind::text AS kind, status::text AS status, to_address, pdf_id
         FROM media.emails WHERE order_id = $1 ORDER BY sent_at, kind`,
      [order_id],
      c
    )
  ).rows

for (const who of MISSING) {
  test(`a document send for an order with ${who} is refused and sends and files nothing`, async () => {
    await inOrders(async (c) => {
      const order = await aPurchase(c, who)
      const t = recorder()

      await assert.rejects(
        () => emails.sendDocument(order.id, 'Packing List', PDF, null, 'document_sent', t, c),
        refusedFor(order)
      )

      assert.equal(t.sent.length, 0, 'a message went out')
      assert.deepEqual(await heldFor(c, order.id), { pdfs: 0, emails: 0 })
    })
  })

  test(`a priced notice for an order with ${who} is refused before an invoice is stored`, async () => {
    await inOrders(async (c) => {
      const order = await aPurchase(c, who)
      const t = recorder()

      await assert.rejects(
        async () => emails.sendPricedEmail(await inputs.invoiceInputs(order.id, c), t, c),
        refusedFor(order)
      )

      assert.equal(t.sent.length, 0, 'a message went out')
      assert.deepEqual(await heldFor(c, order.id), { pdfs: 0, emails: 0 })
    })
  }, 120_000)
}

test('a document send for an order with an addressee mails it and files one row', async () => {
  await inOrders(async (c) => {
    const order = await aPurchase(c, 'present')
    const t = recorder()

    await emails.sendDocument(order.id, 'Packing List', PDF, null, 'document_sent', t, c)

    assert.equal(t.sent.length, 1, 'the document was not mailed once')
    assert.equal(t.sent[0]!.attachments?.length, 1)
    const rows = await filed(c, order.id)
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.kind, 'document_sent')
    assert.equal(rows[0]!.status, 'sent')
    assert.equal(rows[0]!.to_address, t.sent[0]!.to)
    assert.deepEqual(await heldFor(c, order.id), { pdfs: 0, emails: 1 })
  })
})

test('a priced notice for an order with an addressee stores its invoice and files one row', async () => {
  await inOrders(async (c) => {
    const order = await aPurchase(c, 'present')
    const t = recorder()

    await emails.sendPricedEmail(await inputs.invoiceInputs(order.id, c), t, c)

    assert.equal(t.sent.length, 1, 'the notice was not mailed once')
    assert.deepEqual(await heldFor(c, order.id), { pdfs: 1, emails: 1 })
    const [row] = await filed(c, order.id)
    assert.equal(row!.kind, 'purchase_order_priced')
    assert.equal(row!.status, 'sent')
    const stored = await query<{ id: string; kind: string }>(
      `SELECT id, kind::text AS kind FROM media.pdfs WHERE order_id = $1`,
      [order.id],
      c
    )
    assert.deepEqual(stored.rows, [{ id: row!.pdf_id, kind: 'invoice' }])
  })
}, 120_000)

test('a document send mails an order whose user holds text before the placeholder domain', async () => {
  await inOrders(async (c) => {
    const email = `a-${aTag()}@xphone.dorado.invalid`
    const order = await aPurchase(c, { email })
    const t = recorder()

    await emails.sendDocument(order.id, 'Packing List', PDF, null, 'document_sent', t, c)

    assert.equal(t.sent.length, 1, 'the document was not mailed once')
    assert.equal(t.sent[0]!.to, email)
    assert.deepEqual(await heldFor(c, order.id), { pdfs: 0, emails: 1 })
  })
})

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

type Mailer = {
  name: string
  kind: EmailKind
  prepare?: (c: PoolClient, order: BuiltOrder) => Promise<void>
  send: (c: PoolClient, order: BuiltOrder, t: Transport) => Promise<void>
}

const MAILERS: Mailer[] = [
  {
    name: 'order received',
    kind: 'purchase_order_created',
    send: (c, o, t) => emails.sendOrderReceived(o.id, t, c),
  },
  {
    name: 'shipment sent',
    kind: 'shipment_sent',
    prepare: inTransit,
    send: (c, o, t) => emails.sendShipmentSent(o.id, t, c),
  },
  {
    name: 'shipment received',
    kind: 'shipment_received',
    prepare: delivered,
    send: (c, o, t) => emails.sendShipmentReceived(o.id, t, c),
  },
  {
    name: 'pickup booked',
    kind: 'pickup_booked',
    prepare: (c, o) => aBooking(c, o.id, 'PICKUP'),
    send: (c, o, t) => emails.sendPickupBooked(o.id, t, c),
  },
  {
    name: 'pickup complete',
    kind: 'pickup_complete',
    prepare: (c, o) => aBooking(c, o.id, 'PICKUP'),
    send: (c, o, t) => emails.sendPickupComplete(o.id, t, c),
  },
  {
    name: 'appointment booked',
    kind: 'appointment_booked',
    prepare: (c, o) => aBooking(c, o.id, 'APPOINTMENT'),
    send: (c, o, t) => emails.sendAppointmentBooked(o.id, t, c),
  },
  {
    name: 'appointment reminder',
    kind: 'appointment_tomorrow',
    prepare: (c, o) => aBooking(c, o.id, 'APPOINTMENT'),
    send: (c, o, t) => emails.sendAppointmentTomorrow(o.id, t, c),
  },
  {
    name: 'payout sent',
    kind: 'payout_sent',
    send: (c, o, t) => emails.sendPayoutSent(o.id, t, c),
  },
]

for (const mailer of MAILERS) {
  for (const who of MISSING) {
    test(`the ${mailer.name} mailer for an order with ${who} resolves and sends and files nothing`, async () => {
      await inOrders(async (c) => {
        const t = recorder()

        const control = await aPurchase(c, 'present')
        await mailer.prepare?.(c, control)
        await mailer.send(c, control, t)
        assert.equal(t.sent.length, 1, 'the same order with an addressee was not mailed once')
        assert.deepEqual(
          (await filed(c, control.id)).map((row) => row.kind),
          [mailer.kind]
        )

        const order = await aPurchase(c, who)
        await mailer.prepare?.(c, order)
        await mailer.send(c, order, t)

        assert.equal(t.sent.length, 1, `a message went out for an order with ${who}`)
        assert.deepEqual(await heldFor(c, order.id), { pdfs: 0, emails: 0 })
      })
    }, 120_000)
  }
}

const SRC = path.resolve(import.meta.dirname, '..', '..', '..', '..')
const TEST_SUPPORT = path.join(SRC, 'shared', 'testing')

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'tests' && full !== TEST_SUPPORT) yield* sources(full)
    } else if (/\.(ts|sql)$/.test(entry.name)) {
      yield full
    }
  }
}

const statements = (file: string): string => {
  const text = readFileSync(file, 'utf8')
  return file.endsWith('.sql')
    ? text.replace(/--.*$/gm, '')
    : text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

test('the email service compares no address length: the addressee is read from one place', () => {
  const service = path.join(SRC, 'domains', 'documents', 'emails', 'service.ts')
  const comparing = statements(service)
    .split('\n')
    .filter((line) => /\bemail\.length\b/.test(line))
  assert.deepEqual(comparing, [])
})

test('the placeholder domain is spelled in the auth rules and nowhere else in the source', () => {
  const spelled = [...sources(SRC)]
    .filter((file) => /phone\.dorado\.invalid/i.test(statements(file)))
    .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
  assert.deepEqual(spelled, ['domains/accounts/auth/rules.ts'])
})
