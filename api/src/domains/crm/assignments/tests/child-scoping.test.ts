import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { NextFunction, Request, Response } from 'express'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { auth } from '#accounts/auth/client.ts'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import {
  aCart,
  aLead,
  aPaymentIntent,
  aPayout,
  aShipment,
  aTag,
  aUser,
  anOrder,
  anUnknownId,
} from '#shared/testing/builders/index.ts'
import { aRefinerOrder, anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'
import { requireParentAssigned } from '#crm/assignments/guard.ts'
import { statusOfDomainError } from '#shared/errors.ts'
import * as images from '#db/media/images/repo.ts'
import * as lotImages from '#db/inventory/lot-images/repo.ts'
import type { AssignmentParentKind } from '@dorado/contracts'

// Ruling 155: a row named by its own id (a lot, a payout, a shipment ...) or
// by an id in the body follows the subject it hangs off. An employee reaches
// it only through a subject assigned to them; an owner reaches all of it.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

type Method = 'get' | 'post' | 'patch' | 'delete'

const one = async (c: PoolClient, sql: string, params: unknown[]): Promise<string> =>
  (await c.query<{ id: string }>(sql, params)).rows[0]!.id

// One side of the world: a customer and a purchase order (with a lot, a
// shipment, a payout account, money movements, a dispute, a lock, a claim)
// and a refiner order with a refiner lot, all assigned to `assignee`.
async function side(c: PoolClient, assignee: string) {
  const customer = await aUser(c)
  await assignTo(c, 'auth.users', customer.id, assignee)
  const order = await anOrder(c, customer, { direction: 'purchase' }).withLots(2).withSpots()
  await assignTo(c, 'orders.orders', order.id, assignee)
  const link = await one(
    c,
    `SELECT id FROM orders.lots WHERE order_id = $1 ORDER BY created_at, id LIMIT 1`,
    [order.id]
  )
  const lot = await one(c, `SELECT lot_id AS id FROM orders.lots WHERE id = $1`, [link])
  const shipment = await aShipment(c, order)
  const detail = (await aPayout(c, customer)).id
  const transfer = (kind: 'payout' | 'charge') =>
    one(
      c,
      `INSERT INTO payments.transfers (order_id, amount, kind, rail, state)
       VALUES ($1, 10, $2, 'ACH', 'Not sent') RETURNING id`,
      [order.id, kind]
    )
  const refiner = await aRefinerOrder(c, assignee)
  const photo = await images.create(
    {
      user_id: customer.id,
      bucket: 'test-bucket',
      path: `${customer.id}/`,
      filename: `probe-${aTag()}.jpg`,
      mime_type: 'image/jpeg',
    },
    c
  )
  await lotImages.create(lot, photo.id, c)
  return {
    customer,
    image: photo.id,
    text: await one(
      c,
      `INSERT INTO crm.sms_messages
              (direction, provider, provider_sid, from_number, to_number, body, status, user_id)
       VALUES ('inbound', 'twilio', $1, '+15125550001', '+15125550000', 'hello', 'received', $2)
       RETURNING id`,
      [`SM${aTag()}`, customer.id]
    ),
    call: await one(
      c,
      `INSERT INTO crm.calls (provider, provider_sid, direction, from_number, to_number, status, user_id)
       VALUES ('twilio', $1, 'inbound', '+15125550001', '+15125550000', 'completed', $2)
       RETURNING id`,
      [`CA${aTag()}`, customer.id]
    ),
    order,
    link,
    lot,
    shipment,
    detail,
    payout: await transfer('payout'),
    charge: await transfer('charge'),
    inbound: await one(
      c,
      `INSERT INTO payments.inbound_transactions (amount, occurred_at, source, order_id)
       VALUES (10, now(), 'manual', $1) RETURNING id`,
      [order.id]
    ),
    dispute: await one(
      c,
      `INSERT INTO orders.purity_disputes (order_id, lot_id, claimed_purity, reason)
       VALUES ($1, $2, 0.5, 'the assay is low') RETURNING id`,
      [order.id, lot]
    ),
    lock: await one(
      c,
      `INSERT INTO orders.spot_locks (order_id, metal_id, action, bid, ask)
       SELECT $1, metal_id, 'lock', 1, 2 FROM orders.spots WHERE order_id = $1 LIMIT 1
       RETURNING id`,
      [order.id]
    ),
    claim: await one(
      c,
      `INSERT INTO shipping.claims (shipment_id, kind, amount) VALUES ($1, 'lost', 10) RETURNING id`,
      [shipment.id]
    ),
    pickup: await one(
      c,
      `INSERT INTO shipping.pickups (shipment_id, status) VALUES ($1, 'scheduled') RETURNING id`,
      [shipment.id]
    ),
    refiner,
    refiner_id: await one(c, `SELECT refiner_id AS id FROM refining.orders WHERE id = $1`, [
      refiner.id,
    ]),
    refinerLot: await one(
      c,
      `INSERT INTO refining.lots (refining_order_id, lot_id)
       SELECT $1, lot_id FROM orders.lots WHERE order_id = $2 AND lot_id <> $3 LIMIT 1
       RETURNING id`,
      [refiner.id, order.id, lot]
    ),
    lead: await aLead(c, { assigned_to_id: assignee }),
    refinerNote: await one(
      c,
      `INSERT INTO crm.notes (refining_order_id, body) VALUES ($1, 'a refiner note') RETURNING id`,
      [refiner.id]
    ),
    checkout: (await aCart(c, customer, { direction: 'purchase' })).id,
  }
}

type Side = Awaited<ReturnType<typeof side>>

// Each probe names one child kind, reached through a side's subject. An
// employee who names a colleague's gets 403, unless the probe says `refused`:
// a route that does not know the id at all answers 404 to everyone.
const PROBES: {
  kind: string
  method: Method
  url: (s: Side, mine: Side) => string
  body?: (s: Side) => object
  refused?: number
}[] = [
  { kind: 'lot', method: 'patch', url: (s) => `/api/orders/lots/${s.link}`, body: () => ({}) },
  {
    kind: 'lot (dispute)',
    method: 'post',
    url: (s) => `/api/orders/lots/${s.link}/disputes`,
    body: () => ({}),
  },
  { kind: 'inventory_lot', method: 'get', url: (s) => `/api/lots/${s.lot}` },
  { kind: 'payout', method: 'get', url: (s) => `/api/payments/payouts/${s.payout}` },
  { kind: 'charge', method: 'get', url: (s) => `/api/payments/charges/${s.charge}` },
  { kind: 'detail', method: 'get', url: (s) => `/api/payments/details/${s.detail}` },
  { kind: 'inbound', method: 'post', url: (s) => `/api/payments/inbound/${s.inbound}/unmatch` },
  {
    kind: 'dispute',
    method: 'patch',
    url: (s) => `/api/orders/disputes/${s.dispute}`,
    body: () => ({}),
  },
  { kind: 'shipment', method: 'get', url: (s) => `/api/shipments/${s.shipment.id}` },
  {
    kind: 'shipment (claims)',
    method: 'get',
    url: (s) => `/api/shipments/${s.shipment.id}/claims`,
  },
  {
    kind: 'claim',
    method: 'patch',
    url: (s, mine) => `/api/shipments/${mine.shipment.id}/claims/${s.claim}`,
    body: () => ({}),
  },
  {
    kind: 'refining_lot',
    method: 'patch',
    url: (s) => `/api/refining/lots/${s.refinerLot}`,
    body: () => ({}),
  },
  { kind: 'spot_lock', method: 'post', url: (s) => `/api/spots/locks/${s.lock}/unlock` },
  { kind: 'lead estimate', method: 'get', url: (s) => `/api/pricing/lead-estimates/${s.lead.id}` },
  {
    kind: 'fulfillment (body)',
    method: 'post',
    url: () => '/api/fulfillments/set_status',
    body: (s) => ({ fulfillment_id: s.shipment.fulfillment_id, status: 'PENDING' }),
  },
  {
    kind: 'customer addresses',
    method: 'get',
    url: (s) => `/api/addresses?user_id=${s.customer.id}`,
  },
  {
    kind: 'customer checkout',
    method: 'get',
    url: (s) => `/api/checkout/lots?direction=purchase&user_id=${s.customer.id}`,
  },
  {
    kind: 'payout open (body order)',
    method: 'post',
    url: () => '/api/payments/payouts',
    body: (s) => ({ order_id: s.order.id }),
  },
  {
    kind: 'charge open (body order)',
    method: 'post',
    url: () => '/api/payments/charges',
    body: (s) => ({ order_id: s.order.id }),
  },
  {
    kind: 'payout open (body refiner order)',
    method: 'post',
    url: () => '/api/payments/payouts',
    body: (s) => ({ refining_order_id: s.refiner.id }),
  },
  {
    kind: 'pay_to (customer)',
    method: 'get',
    url: (s) => `/api/payments/payouts/pay_to?user_id=${s.customer.id}`,
  },
  {
    kind: 'inbound candidates (order)',
    method: 'get',
    url: (s) => `/api/payments/inbound/candidates?order_id=${s.order.id}`,
  },
  {
    kind: 'pool lock (body refiner order)',
    method: 'post',
    url: () => '/api/refining/pool/locks',
    body: (s) => ({ refining_order_id: s.refiner.id }),
  },
  {
    kind: 'batch (body orders)',
    method: 'post',
    url: () => '/api/refining/orders/batch',
    body: (s) => ({ order_ids: [s.order.id] }),
  },
  {
    kind: 'batch (body lots)',
    method: 'post',
    url: () => '/api/refining/orders/batch',
    body: (s) => ({ lot_ids: [s.lot] }),
  },
  {
    kind: 'order quote (own-order body)',
    method: 'post',
    url: () => '/api/quotes/order',
    body: (s) => ({ order_id: s.order.id }),
  },
  // Surfaces dev gained after the roles lane was written.
  {
    kind: 'refiner order notes (query)',
    method: 'get',
    url: (s) => `/api/notes?refining_order_id=${s.refiner.id}`,
  },
  {
    kind: 'refiner order note',
    method: 'patch',
    url: (s) => `/api/notes/${s.refinerNote}`,
    body: () => ({ body: 'edited' }),
  },
  {
    kind: 'order preview (body customer)',
    method: 'post',
    url: () => '/api/pricing/preview',
    body: (s) => ({ kind: 'customer_purchase', user_id: s.customer.id, lots: [] }),
  },
  {
    kind: 'order preview (body lots)',
    method: 'post',
    url: () => '/api/pricing/preview',
    body: (s) => ({ kind: 'refiner_sale', lot_ids: [s.lot] }),
  },
  {
    kind: 'customer bank links',
    method: 'get',
    url: (s) => `/api/accounts/${s.customer.id}/bank-links`,
  },
  { kind: 'lead restore', method: 'post', url: (s) => `/api/leads/${s.lead.id}/restore` },
  {
    kind: 'lead document url',
    method: 'get',
    url: (s) => `/api/leads/${s.lead.id}/documents/${anUnknownId()}/url`,
  },
  {
    kind: 'lead estimate item images',
    method: 'get',
    url: (s) => `/api/leads/${s.lead.id}/estimate/items/${anUnknownId()}/images`,
  },
  // Roles-2 round 3. B5: lots named in the body of a refiner order's create
  // or add-lots follow the order they came in on.
  {
    kind: 'refiner order create (body lots)',
    method: 'post',
    url: () => '/api/refining/orders',
    body: (s) => ({ refiner_id: s.refiner_id, direction: 'sell', lot_ids: [s.lot] }),
  },
  {
    kind: 'refiner order add lots (body lots)',
    method: 'post',
    url: (_s, mine) => `/api/refining/orders/${mine.refiner.id}/lots`,
    body: (s) => ({ lot_ids: [s.lot] }),
  },
  // B7: money reads that name their subject in the body or the query.
  {
    kind: 'refiner order quote (body refiner order)',
    method: 'post',
    url: () => '/api/quotes/refining_order',
    body: (s) => ({ refining_order_id: s.refiner.id }),
  },
  {
    kind: 'order profit breakdown (body order)',
    method: 'post',
    url: () => '/api/quotes/profit_breakdown',
    body: (s) => ({ order_id: s.order.id }),
  },
  {
    kind: 'selection summary (query orders)',
    method: 'get',
    url: (s) => `/api/pricing/selection?order_ids=${s.order.id}`,
  },
  {
    kind: 'lead estimate totals (query lead)',
    method: 'get',
    url: (s) => `/api/pricing/lead-estimates?lead_ids=${s.lead.id}`,
  },
  {
    kind: 'lead estimate totals (query list holding a colleague lead)',
    method: 'get',
    url: (s, mine) => `/api/pricing/lead-estimates?lead_ids=${mine.lead.id},${s.lead.id}`,
  },
  // B9: a fulfillment is created for the order or refiner order the body names.
  {
    kind: 'fulfillment create (body order)',
    method: 'post',
    url: () => '/api/fulfillments',
    body: (s) => ({ order_id: s.order.id }),
  },
  {
    kind: 'fulfillment create (body refiner order)',
    method: 'post',
    url: () => '/api/fulfillments',
    body: (s) => ({ refining_order_id: s.refiner.id }),
  },
  // Roles-2 round 4. The routes that read an id from the path with a lenient
  // reader, the image route, the query forms and the lists.
  { kind: 'lead (read)', method: 'get', url: (s) => `/api/leads/${s.lead.id}` },
  {
    kind: 'lead (patch)',
    method: 'patch',
    url: (s) => `/api/leads/${s.lead.id}`,
    body: () => ({ name: 'Edited Name' }),
  },
  {
    kind: 'lead (convert)',
    method: 'post',
    url: (s) => `/api/leads/${s.lead.id}/convert`,
    body: () => ({}),
  },
  { kind: 'customer (read)', method: 'get', url: (s) => `/api/users/${s.customer.id}` },
  { kind: 'image url', method: 'get', url: (s) => `/api/images/${s.image}/url` },
  { kind: 'text message', method: 'get', url: (s) => `/api/sms/${s.text}` },
  { kind: 'call', method: 'get', url: (s) => `/api/calls/${s.call}` },
  {
    kind: 'lead notes (query lead)',
    method: 'get',
    url: (s) => `/api/notes?lead_id=${s.lead.id}`,
  },
  {
    kind: 'customer notes (query user)',
    method: 'get',
    url: (s) => `/api/notes?user_id=${s.customer.id}`,
  },
  {
    kind: 'lead texts (query lead)',
    method: 'get',
    url: (s) => `/api/sms?lead_id=${s.lead.id}`,
  },
  {
    kind: 'lots combine (body lots)',
    method: 'post',
    url: () => '/api/lots/combine',
    body: (s) => ({ lot_ids: [s.lot] }),
  },
  {
    kind: 'lead estimate totals (query list, a space after the comma)',
    method: 'get',
    url: (s, mine) => `/api/pricing/lead-estimates?lead_ids=${mine.lead.id},%20${s.lead.id}`,
  },
  // Roles-2 round 5. The checkout quote names its customer in the query, like
  // the checkout reads; a pickup and a label are named by id in the body.
  {
    kind: 'checkout quote (query customer)',
    method: 'get',
    url: (s) => `/api/quotes/checkout?direction=purchase&user_id=${s.customer.id}`,
  },
  {
    kind: 'pickup (body)',
    method: 'post',
    url: () => '/api/shipping/cancel_pickup',
    body: (s) => ({ pickup_id: s.pickup }),
  },
  {
    kind: 'label (body shipment)',
    method: 'post',
    url: () => '/api/shipping/cancel_label',
    body: (s) => ({ shipment_id: s.shipment.id }),
  },
  // A refiner lot is edited at its own route, so the orders
  // route answers 404 for the id of one, whoever holds its refiner order. A
  // fulfillment for a checkout is judged by the checkout's customer.
  {
    kind: 'refiner lot at the orders route',
    method: 'patch',
    url: (s) => `/api/orders/lots/${s.refinerLot}`,
    body: () => ({ purity: 0.5 }),
    refused: 404,
  },
  {
    kind: 'fulfillment create (body checkout)',
    method: 'post',
    url: () => '/api/fulfillments',
    body: (s) => ({ checkout_id: s.checkout }),
  },
]

const send = (method: Method, url: string, body?: object) =>
  request(app)
    [method](url)
    .send(body ?? {})

for (const probe of PROBES) {
  test(`${probe.kind}: an employee reaches it through their subject only; an owner, always`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const me = await anEmployee(c)
        const other = await anEmployee(c)
        const owner = await anOwner(c)
        const mine = await side(c, me.id)
        const theirs = await side(c, other.id)
        await as(
          me,
          async () => {
            const allowed = await send(probe.method, probe.url(mine, mine), probe.body?.(mine))
            assert.notEqual(
              allowed.status,
              403,
              `${probe.kind} of my own answered 403: ${allowed.text}`
            )
            const refused = await send(probe.method, probe.url(theirs, mine), probe.body?.(theirs))
            assert.equal(
              refused.status,
              probe.refused ?? 403,
              `${probe.kind} of a colleague's answered ${refused.status}`
            )
          },
          'employee'
        )
        await as(
          owner,
          async () => {
            const res = await send(probe.method, probe.url(theirs, mine), probe.body?.(theirs))
            assert.notEqual(res.status, 403, `the owner was refused ${probe.kind}: ${res.text}`)
          },
          'owner'
        )
      },
      { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
    )
  })
}

// Roles-2 round 4. An id has one meaning at the guard: the hyphenated form, in
// either case, is the id the handler reads; any other spelling in a place that
// takes a uuid is refused with 400 before the handler sees it.
const UUID_ANYWHERE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
type Spelling = 'upper' | 'compact' | 'braced'
const respell = (id: string, how: Spelling, inUrl: boolean): string => {
  if (how === 'upper') return id.toUpperCase()
  if (how === 'compact') return id.replace(/-/g, '')
  return inUrl ? `%7B${id}%7D` : `{${id}}`
}
const spell = (text: string, how: Spelling, inUrl: boolean): string =>
  text.replace(UUID_ANYWHERE, (id) => respell(id, how, inUrl))

type Probe = (typeof PROBES)[number]
const spelled = (probe: Probe, s: Side, mine: Side, how: Spelling) => ({
  url: spell(probe.url(s, mine), how, true),
  body: probe.body
    ? (JSON.parse(spell(JSON.stringify(probe.body(s)), how, false)) as object)
    : undefined,
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS],
  })

for (const probe of PROBES) {
  test(`${probe.kind}: an id in upper case is judged as the same id`, async () => {
    await inWorld(async (c) => {
      const me = await anEmployee(c)
      const other = await anEmployee(c)
      const mine = await side(c, me.id)
      const alsoMine = await side(c, me.id)
      const theirs = await side(c, other.id)
      await as(
        me,
        async () => {
          const lower = await send(probe.method, probe.url(mine, mine), probe.body?.(mine))
          const own = spelled(probe, alsoMine, alsoMine, 'upper')
          const upper = await send(probe.method, own.url, own.body)
          assert.notEqual(
            upper.status,
            403,
            `${probe.kind} of my own, in upper case, answered 403: ${upper.text}`
          )
          if (lower.status !== 400) {
            assert.notEqual(
              upper.status,
              400,
              `${probe.kind} of my own answered ${lower.status} in lower case and 400 in upper: ${upper.text}`
            )
          }
          const colleague = spelled(probe, theirs, mine, 'upper')
          const refused = await send(probe.method, colleague.url, colleague.body)
          assert.equal(
            refused.status,
            probe.refused ?? 403,
            `${probe.kind} of a colleague's, in upper case, answered ${refused.status}`
          )
        },
        'employee'
      )
    })
  })

  test(`${probe.kind}: an id with its hyphens removed is refused with 400`, async () => {
    await inWorld(async (c) => {
      const me = await anEmployee(c)
      const other = await anEmployee(c)
      const mine = await side(c, me.id)
      const theirs = await side(c, other.id)
      await as(
        me,
        async () => {
          const colleague = spelled(probe, theirs, mine, 'compact')
          const refused = await send(probe.method, colleague.url, colleague.body)
          assert.equal(
            refused.status,
            400,
            `${probe.kind} of a colleague's, with no hyphens, answered ${refused.status}`
          )
          const own = spelled(probe, mine, mine, 'compact')
          const odd = await send(probe.method, own.url, own.body)
          assert.equal(
            odd.status,
            400,
            `${probe.kind} of my own, with no hyphens, answered ${odd.status}`
          )
        },
        'employee'
      )
    })
  })
}

test('a list of ids is checked item by item, in any spelling and with a space after the comma', async () => {
  await inWorld(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const mine = await side(c, me.id)
    const theirs = await side(c, other.id)
    const totals = (list: string) => send('get', `/api/pricing/lead-estimates?lead_ids=${list}`)
    const combine = (lot_ids: string[]) => send('post', '/api/lots/combine', { lot_ids })
    await as(
      me,
      async () => {
        const m = mine.lead.id
        const t = theirs.lead.id
        const cases: [string, string, number][] = [
          ['a colleague after a space', `${m},%20${t}`, 403],
          ['a colleague first', `${t},%20${m}`, 403],
          ['a colleague in upper case after a space', `${m},%20${t.toUpperCase()}`, 403],
          ['a colleague with no hyphens', `${m},${t.replace(/-/g, '')}`, 400],
          ['a colleague with no hyphens after a space', `${m},%20${t.replace(/-/g, '')}`, 400],
          ['a word that is not an id', `${m},%20not-an-id`, 400],
        ]
        for (const [what, list, status] of cases) {
          const res = await totals(list)
          assert.equal(res.status, status, `lead_ids with ${what} answered ${res.status}`)
        }
        const own = await totals(`${m},%20${m.toUpperCase()}`)
        assert.notEqual(own.status, 403, 'two of my own leads answered 403')
        assert.notEqual(own.status, 400, 'two of my own leads answered 400')

        const lots: [string, string[], number][] = [
          ['a colleague in upper case', [mine.lot, theirs.lot.toUpperCase()], 403],
          ['a colleague in lower case', [mine.lot, theirs.lot], 403],
          ['a colleague with no hyphens', [mine.lot, theirs.lot.replace(/-/g, '')], 400],
          ['a word that is not an id', [mine.lot, 'not-an-id'], 400],
        ]
        for (const [what, lot_ids, status] of lots) {
          const res = await combine(lot_ids)
          assert.equal(res.status, status, `lot_ids with ${what} answered ${res.status}`)
        }
      },
      'employee'
    )
  })
})

test('a refused PATCH writes nothing, whatever the spelling of the id', async () => {
  await inWorld(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const theirs = await side(c, other.id)
    const theirCustomer = await aUser(c)
    await assignTo(c, 'auth.users', theirCustomer.id, other.id)
    const theirOrder = await anOrder(c, theirCustomer, { direction: 'purchase' }).withLots(1)
    await assignTo(c, 'orders.orders', theirOrder.id, other.id)
    const details = await aPayout(c, theirCustomer, { order: theirOrder, payout_fee: 3 })
    const leadName = async () =>
      (
        await c.query<{ name: string }>(`SELECT name FROM leads.leads WHERE id = $1`, [
          theirs.lead.id,
        ])
      ).rows[0]!.name
    const noteBody = async () =>
      (
        await c.query<{ body: string }>(`SELECT body FROM crm.notes WHERE id = $1`, [
          theirs.refinerNote,
        ])
      ).rows[0]!.body
    const fee = async () =>
      Number(
        (
          await c.query<{ payout_fee: string }>(
            `SELECT payout_fee FROM orders.transactions WHERE order_id = $1`,
            [theirOrder.id]
          )
        ).rows[0]!.payout_fee
      )
    const nameBefore = await leadName()
    const noteBefore = await noteBody()
    const feeBefore = await fee()
    const spellings: [string, (id: string) => string, number][] = [
      ['as it is', (id) => id, 403],
      ['in upper case', (id) => id.toUpperCase(), 403],
      ['with no hyphens', (id) => id.replace(/-/g, ''), 400],
    ]
    await as(
      me,
      async () => {
        for (const [how, spellOf, status] of spellings) {
          const lead = await send('patch', `/api/leads/${spellOf(theirs.lead.id)}`, {
            name: 'Edited Name',
          })
          assert.equal(lead.status, status, `a lead ${how} answered ${lead.status}`)
          const note = await send('patch', `/api/notes/${spellOf(theirs.refinerNote)}`, {
            body: 'edited',
          })
          assert.equal(note.status, status, `a note ${how} answered ${note.status}`)
          const detail = await send('patch', `/api/payments/details/${spellOf(details.id)}`, {
            cost: 9,
          })
          assert.equal(detail.status, status, `payout details ${how} answered ${detail.status}`)
        }
      },
      'employee'
    )
    assert.equal(await leadName(), nameBefore, 'a refused PATCH renamed the lead')
    assert.equal(await noteBody(), noteBefore, 'a refused PATCH edited the note')
    assert.equal(await fee(), feeBefore, 'a refused PATCH changed the payout fee')
  })
})

test('an id wrapped in braces is refused with 400 on a path that takes a uuid', async () => {
  await inWorld(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const mine = await side(c, me.id)
    const theirs = await side(c, other.id)
    await as(
      me,
      async () => {
        for (const s of [mine, theirs]) {
          for (const url of [`/api/images/${s.image}/url`, `/api/leads/${s.lead.id}`]) {
            const braced = url.replace(UUID_ANYWHERE, (id) => `%7B${id}%7D`)
            const res = await send('get', braced)
            assert.equal(res.status, 400, `${braced} answered ${res.status}`)
          }
        }
      },
      'employee'
    )
  })
})

test('a handler that reads an id from the path takes only a uuid, whoever calls it', async () => {
  await inWorld(async (c) => {
    const owner = await anOwner(c)
    const other = await anEmployee(c)
    const theirs = await side(c, other.id)
    const compact = (id: string) => id.replace(/-/g, '')
    const routes: [Method, string, object | undefined][] = [
      ['get', `/api/leads/${compact(theirs.lead.id)}`, undefined],
      ['patch', `/api/leads/${compact(theirs.lead.id)}`, { name: 'Edited Name' }],
      ['post', `/api/leads/${compact(theirs.lead.id)}/convert`, {}],
      ['get', `/api/users/${compact(theirs.customer.id)}`, undefined],
      ['get', `/api/images/${compact(theirs.image)}/url`, undefined],
      ['get', `/api/sms/${compact(theirs.text)}`, undefined],
      ['get', `/api/calls/${compact(theirs.call)}`, undefined],
    ]
    await as(
      owner,
      async () => {
        for (const [method, url, body] of routes) {
          const res = await send(method, url, body)
          assert.equal(res.status, 400, `${method} ${url} answered ${res.status}`)
        }
        const name = await c.query<{ name: string }>(`SELECT name FROM leads.leads WHERE id = $1`, [
          theirs.lead.id,
        ])
        assert.notEqual(name.rows[0]!.name, 'Edited Name', 'a refused PATCH renamed the lead')
        const upper = await send('get', `/api/leads/${theirs.lead.id.toUpperCase()}`)
        assert.equal(upper.status, 200, `the lead in upper case answered ${upper.status}`)
      },
      'owner'
    )
  })
})

test('an inbox key whose id part is not a uuid is refused with 400; a uuid in upper case is the same id', async () => {
  await inWorld(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const mine = await side(c, me.id)
    const theirs = await side(c, other.id)
    const read = (key: string) => send('patch', `/api/inbox/${encodeURIComponent(key)}/read`)
    await as(
      me,
      async () => {
        const cases: [string, number][] = [
          ['user:abc', 400],
          ['user:not-a-uuid-at-all', 400],
          [`user:${theirs.customer.id.replace(/-/g, '')}`, 400],
          [`user:{${theirs.customer.id}}`, 400],
          [`user:${theirs.customer.id}`, 403],
          [`user:${theirs.customer.id.toUpperCase()}`, 403],
          [`user:${mine.customer.id.replace(/-/g, '')}`, 400],
        ]
        for (const [key, status] of cases) {
          const res = await read(key)
          assert.equal(res.status, status, `${key} answered ${res.status}`)
        }
        for (const key of [`user:${mine.customer.id}`, `user:${mine.customer.id.toUpperCase()}`]) {
          const own = await read(key)
          assert.equal(own.status, 200, `${key} answered ${own.status}: ${own.text}`)
        }
      },
      'employee'
    )
  })
})

test('body ids an employee does not hold are refused before any outside call', async () => {
  await inPinnedTransaction(
    async (c) => {
      const me = await anEmployee(c)
      const other = await anEmployee(c)
      const theirs = await side(c, other.id)
      await as(
        me,
        async () => {
          const label = await send('post', '/api/shipping/cancel_label', {
            shipment_id: theirs.shipment.id,
          })
          assert.equal(label.status, 403, `cancel_label answered ${label.status}`)
          const order = await send('post', '/api/orders/admin', {
            direction: 'purchase',
            user_id: theirs.customer.id,
          })
          assert.equal(
            order.status,
            403,
            `an admin order for a colleague's customer answered ${order.status}`
          )
          const pickup = await one(
            c,
            `INSERT INTO shipping.pickups (shipment_id, status) VALUES ($1, 'scheduled') RETURNING id`,
            [theirs.shipment.id]
          )
          const cancel = await send('post', '/api/shipping/cancel_pickup', { pickup_id: pickup })
          assert.equal(cancel.status, 403, `cancel_pickup answered ${cancel.status}`)
          const pdf = await send('post', '/api/pdf/generate_invoice', { order_id: theirs.order.id })
          assert.equal(pdf.status, 403, `an invoice of a colleague's order answered ${pdf.status}`)
          const email = await send('post', '/api/emails/purchase_order_priced', {
            order_id: theirs.order.id,
          })
          assert.equal(
            email.status,
            403,
            `an email for a colleague's order answered ${email.status}`
          )
          const intent = await request(app)
            .get('/api/stripe/retrieve_payment_intent')
            .query({ type: 'admin', user_id: theirs.customer.id })
          assert.equal(
            intent.status,
            403,
            `an admin intent for a colleague's customer answered ${intent.status}`
          )
          const intent_id = (await aPaymentIntent(c, theirs.customer, { order: theirs.order })).id
          const ref = `pi_roles_${intent_id.slice(0, 8)}`
          await c.query(`INSERT INTO payments.attempts (intent_id, provider_ref) VALUES ($1, $2)`, [
            intent_id,
            ref,
          ])
          for (const payment_intent_id of [ref, 'pi_nobody_holds_this']) {
            const cancel = await send('post', '/api/stripe/cancel_payment_intent', {
              payment_intent_id,
            })
            assert.equal(
              cancel.status,
              403,
              `cancelling ${payment_intent_id} answered ${cancel.status}`
            )
          }
          const bank = await send('post', '/api/payments/banks/link_token', {
            user_id: theirs.customer.id,
          })
          assert.equal(
            bank.status,
            403,
            `a bank link for a colleague's customer answered ${bank.status}`
          )
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('a decoy id in the query does not stand in for the body id', async () => {
  await inPinnedTransaction(
    async (c) => {
      const me = await anEmployee(c)
      const other = await anEmployee(c)
      const mineLead = await aLead(c, { assigned_to_id: me.id, phone: '5125550111' })
      const theirsLead = await aLead(c, { assigned_to_id: other.id, phone: '5125550112' })
      await as(
        me,
        async () => {
          for (const url of ['/api/notes', '/api/sms', '/api/sms/consent_request']) {
            const res = await request(app)
              .post(url)
              .query({ lead_id: mineLead.id })
              .send({ lead_id: theirsLead.id, body: 'decoy' })
            assert.equal(res.status, 403, `${url} with a decoy query id answered ${res.status}`)
          }
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

// A disabled employee loses the staff role in the session read, so this test
// does not replace the session layer: the cookie still says "employee", as it
// does for minutes after an owner disables someone, and the API's own fresh
// read decides on every route.
const aSessionRow = async (c: PoolClient, user_id: string): Promise<string> =>
  (
    await c.query<{ id: string }>(
      `INSERT INTO auth.sessions ("userId", token, "expiresAt")
       VALUES ($1, gen_random_uuid()::text, now() + interval '7 days')
       RETURNING id`,
      [user_id]
    )
  ).rows[0]!.id

async function withCookieOf<T>(
  user: { id: string; email: string; name: string },
  session_id: string,
  fn: () => Promise<T>
): Promise<T> {
  const real = auth.api.getSession
  ;(auth.api as Record<string, unknown>).getSession = async () => ({
    user: { id: user.id, role: 'employee', email: user.email, name: user.name },
    session: { id: session_id, userId: user.id },
  })
  try {
    return await fn()
  } finally {
    ;(auth.api as Record<string, unknown>).getSession = real
  }
}

const STAFF_ROUTES = ['/api/orders/sorts']

test('a disabled employee is refused by every staff route', async () => {
  restoreSessions()
  try {
    await inPinnedTransaction(
      async (c) => {
        const me = await anEmployee(c)
        await c.query(`INSERT INTO auth.employees (user_id, enabled) VALUES ($1, false)`, [me.id])
        const session_id = await aSessionRow(c, me.id)
        await withCookieOf(me, session_id, async () => {
          for (const url of STAFF_ROUTES) {
            const res = await request(app).get(url)
            assert.equal(res.status, 403, `a disabled employee answered ${res.status} on ${url}`)
          }
        })
        await c.query(`UPDATE auth.employees SET enabled = true WHERE user_id = $1`, [me.id])
        await withCookieOf(me, session_id, async () => {
          for (const url of STAFF_ROUTES) {
            assert.equal((await request(app).get(url)).status, 200, `an enabled employee on ${url}`)
          }
        })
      },
      { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
    )
  } finally {
    await mockSessions()
  }
})

test('an owner moving a user onto the staff enables their employee row, and off it disables it', async () => {
  await inPinnedTransaction(
    async (c) => {
      const owner = await anOwner(c)
      const person = await aUser(c)
      const enabled = async () =>
        (
          await c.query<{ enabled: boolean }>(
            `SELECT enabled FROM auth.employees WHERE user_id = $1`,
            [person.id]
          )
        ).rows[0]?.enabled
      await as(
        owner,
        async () => {
          const up = await request(app).patch(`/api/users/${person.id}`).send({ role: 'employee' })
          assert.equal(up.status, 200, up.text)
          assert.equal(await enabled(), true)
          const down = await request(app).patch(`/api/users/${person.id}`).send({ role: 'user' })
          assert.equal(down.status, 200, down.text)
          assert.equal(await enabled(), false)
        },
        'owner'
      )
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('an array of ids, in the query or the body, is checked item by item', async () => {
  await inPinnedTransaction(
    async (c) => {
      const me = await anEmployee(c)
      const other = await anEmployee(c)
      const mineLead = await aLead(c, { assigned_to_id: me.id, phone: '5125550121' })
      const theirsLead = await aLead(c, { assigned_to_id: other.id, phone: '5125550122' })
      await as(
        me,
        async () => {
          const query = await request(app).get(
            `/api/notes?lead_id[]=${mineLead.id}&lead_id[]=${theirsLead.id}`
          )
          assert.equal(
            query.status,
            403,
            `a query array with a colleague's lead answered ${query.status}`
          )
          const repeated = await request(app).get(
            `/api/notes?lead_id=${mineLead.id}&lead_id=${theirsLead.id}`
          )
          assert.equal(repeated.status, 403, `a repeated query key answered ${repeated.status}`)
          const body = await request(app)
            .post('/api/notes')
            .send({ lead_id: [mineLead.id, theirsLead.id], body: 'decoy' })
          assert.equal(
            body.status,
            403,
            `a body array with a colleague's lead answered ${body.status}`
          )
        },
        'employee'
      )
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

test('the inventory list shows an employee only lots on their orders; an owner, all', async () => {
  await inPinnedTransaction(
    async (c) => {
      const me = await anEmployee(c)
      const other = await anEmployee(c)
      const owner = await anOwner(c)
      const mine = await side(c, me.id)
      const theirs = await side(c, other.id)
      const ids = async () =>
        ((await request(app).get('/api/lots')).body as { id: string }[]).map((l) => l.id)
      await as(
        me,
        async () => {
          const seen = await ids()
          assert.ok(seen.includes(mine.lot), 'the employee lost a lot on their order')
          assert.ok(!seen.includes(theirs.lot), "the employee saw a lot on a colleague's order")
        },
        'employee'
      )
      await as(
        owner,
        async () => {
          const seen = await ids()
          assert.ok(
            seen.includes(mine.lot) && seen.includes(theirs.lot),
            'the owner is missing a lot'
          )
        },
        'owner'
      )
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

// B9: POST /api/fulfillments names an order or a refiner order in its body. An
// employee makes one for a subject assigned to them, and for no other.
test("an employee does not create a fulfillment on a colleague's order or refiner order", async () => {
  await inPinnedTransaction(
    async (c) => {
      const me = await anEmployee(c)
      const other = await anEmployee(c)
      const owner = await anOwner(c)
      const customer = await aUser(c)
      const mineOrder = await anOrder(c, customer, { direction: 'purchase' }).withLots(1)
      const theirOrder = await anOrder(c, customer, { direction: 'purchase' }).withLots(1)
      await assignTo(c, 'orders.orders', mineOrder.id, me.id)
      await assignTo(c, 'orders.orders', theirOrder.id, other.id)
      const mineRefiner = await aRefinerOrder(c, me.id)
      const theirRefiner = await aRefinerOrder(c, other.id)
      const countFor = async (column: 'order_id' | 'refining_order_id', id: string) =>
        (
          await c.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM fulfillments.fulfillments WHERE ${column} = $1`,
            [id]
          )
        ).rows[0]!.n
      await as(
        me,
        async () => {
          const order = await send('post', '/api/fulfillments', { order_id: theirOrder.id })
          assert.equal(order.status, 403, `a colleague's order answered ${order.status}`)
          assert.equal(await countFor('order_id', theirOrder.id), 0, 'a fulfillment was written')
          const refining = await send('post', '/api/fulfillments', {
            refining_order_id: theirRefiner.id,
          })
          assert.equal(
            refining.status,
            403,
            `a colleague's refiner order answered ${refining.status}`
          )
          assert.equal(
            await countFor('refining_order_id', theirRefiner.id),
            0,
            'a fulfillment was written'
          )

          const own = await send('post', '/api/fulfillments', { order_id: mineOrder.id })
          assert.equal(own.status, 200, `an order of their own answered ${own.status}: ${own.text}`)
          assert.equal(await countFor('order_id', mineOrder.id), 1)
          const ownRefining = await send('post', '/api/fulfillments', {
            refining_order_id: mineRefiner.id,
          })
          assert.equal(
            ownRefining.status,
            200,
            `a refiner order of their own answered ${ownRefining.status}: ${ownRefining.text}`
          )
        },
        'employee'
      )
      await as(
        owner,
        async () => {
          const res = await send('post', '/api/fulfillments', { order_id: theirOrder.id })
          assert.equal(res.status, 200, `the owner was refused: ${res.text}`)
          assert.equal(await countFor('order_id', theirOrder.id), 1)
        },
        'owner'
      )
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS] }
  )
})

// Roles-2 round 5. What the guard itself answers, with no handler behind it. A
// handler that reads the same id with a strict contract refuses a spelling the
// guard let through, so the routes above cannot tell a guard that judges an id
// as an id from one that judges it as text; the guard called as middleware can.
// No request reaches a carrier or the payment provider.
type Guard = ReturnType<typeof requireParentAssigned>

const statusOfRefusal = (err: unknown): number | undefined =>
  (err as { statusCode?: number })?.statusCode ?? statusOfDomainError(err) ?? undefined

const guardAnswer = async (
  guard: Guard,
  user: { id: string; role: string },
  body: Record<string, unknown>
): Promise<string> => {
  let passed = false
  const req = { user, query: {}, params: {}, body } as unknown as Request
  try {
    await guard(
      req,
      {} as Response,
      (() => {
        passed = true
      }) as NextFunction
    )
  } catch (err) {
    return `refused ${statusOfRefusal(err) ?? 'with an error that has no status'}`
  }
  return passed ? 'passed' : 'neither passed nor refused'
}

// A pickup and a label are named by id in the body: the guard reads the id as
// an id, the hyphenated uuid in either case, and refuses any other spelling
// with 400 itself.
const BY_ID: [AssignmentParentKind, string, (s: Side) => string][] = [
  ['pickup', 'pickup_id', (s) => s.pickup],
  ['shipment', 'shipment_id', (s) => s.shipment.id],
]

for (const [kind, name, idOf] of BY_ID) {
  test(`the ${kind} guard reads ${name} as an id: a colleague's is 403 in either case, no hyphens is 400, an employee's own passes in either case`, async () => {
    await inWorld(async (c) => {
      const me = await anEmployee(c)
      const other = await anEmployee(c)
      const mine = await side(c, me.id)
      const theirs = await side(c, other.id)
      const guard = requireParentAssigned(kind, name, 'query-and-body')
      const employee = { id: me.id, role: 'employee' }
      const answers = async (id: string) => guardAnswer(guard, employee, { [name]: id })
      const cases: [string, string, string][] = [
        ["a colleague's", idOf(theirs), 'refused 403'],
        ["a colleague's, in upper case", idOf(theirs).toUpperCase(), 'refused 403'],
        ["a colleague's, with no hyphens", idOf(theirs).replace(/-/g, ''), 'refused 400'],
        ['my own', idOf(mine), 'passed'],
        ['my own, in upper case', idOf(mine).toUpperCase(), 'passed'],
        ['my own, with no hyphens', idOf(mine).replace(/-/g, ''), 'refused 400'],
        ['my own, in braces', `{${idOf(mine)}}`, 'refused 400'],
      ]
      for (const [what, id, expected] of cases) {
        assert.equal(await answers(id), expected, `the ${kind} guard on ${what}`)
      }
    })
  })
}

// Roles-2 round 5. A payment intent is named by the provider's own reference,
// so the guard judges its key as text, not as an id: a key an employee does
// not hold is refused with 403 in every spelling (never with 400, which is
// what an id spelled badly gets), and the reference of an intent on their own
// order passes.
const intentGuard = requireParentAssigned('payment_intent', 'payment_intent_id', 'query-and-body')

const anIntentOn = async (c: PoolClient, s: Side) => {
  const intent = await aPaymentIntent(c, s.customer, { order: s.order })
  const ref = `pi_roles_${intent.id.slice(0, 8)}`
  await c.query(`INSERT INTO payments.attempts (intent_id, provider_ref) VALUES ($1, $2)`, [
    intent.id,
    ref,
  ])
  return { id: intent.id, ref }
}

test("a payment intent key is judged as text: a colleague's is refused with 403 in every spelling, an employee's own passes", async () => {
  await inWorld(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const mine = await side(c, me.id)
    const theirs = await side(c, other.id)
    const own = await anIntentOn(c, mine)
    const colleagues = await anIntentOn(c, theirs)
    const employee = { id: me.id, role: 'employee' }
    const answers = (payment_intent_id: string) =>
      guardAnswer(intentGuard, employee, { payment_intent_id })

    assert.equal(await answers(own.ref), 'passed', 'the reference of my own intent')

    const keys: [string, string][] = [
      ['the reference', colleagues.ref],
      ['the reference in upper case', colleagues.ref.toUpperCase()],
      ['the intent id with no hyphens', colleagues.id.replace(/-/g, '')],
      ['the intent id in upper case', colleagues.id.toUpperCase()],
      ['a key nobody holds', 'pi_nobody_holds_this'],
      ['a key that looks like a badly spelled id', 'not-a-uuid-at-all'],
    ]
    for (const [what, key] of keys) {
      assert.equal(await answers(key), 'refused 403', `${what} at the guard`)
    }
    await as(
      me,
      async () => {
        for (const [what, payment_intent_id] of keys) {
          const res = await send('post', '/api/stripe/cancel_payment_intent', { payment_intent_id })
          assert.equal(res.status, 403, `cancelling by ${what} answered ${res.status}: ${res.text}`)
        }
      },
      'employee'
    )
  })
})
