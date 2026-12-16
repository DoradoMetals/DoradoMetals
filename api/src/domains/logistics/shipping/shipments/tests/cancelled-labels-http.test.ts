import { test, afterAll, beforeEach, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { anEmployee, assignTo } from '#shared/testing/roles.ts'
import { runWithActor } from '#shared/http/actor.ts'
import {
  aUser,
  anAdmin,
  anOrder,
  aShipment,
  anUnlabelledShipment,
  aCancelledLabel,
  anUnknownId,
  someScans,
} from '#shared/testing/builders/index.ts'
import * as operations from '#logistics/shipping/operations/service.ts'
import * as shipmentActions from '#logistics/shipping/shipments/actions.service.ts'

const carrierCalls = vi.hoisted((): string[] => [])
const doors = vi.hoisted((): Record<string, (...args: any[]) => Promise<unknown>> => ({}))

vi.mock('#logistics/shipping/operations/handler.ts', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  return Object.fromEntries(
    Object.keys(real).map((name) => [
      name,
      async (...args: unknown[]) => {
        carrierCalls.push(name)
        const door = doors[name]
        if (door) return await door(...args)
        throw new Error(`a carrier call reached the handler: ${name}`)
      },
    ])
  )
})

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

beforeEach(() => {
  carrierCalls.length = 0
  for (const name of Object.keys(doors)) delete doors[name]
})

const OPTS = {
  actor: TEST_ACTOR.id,
  lock: [LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS, LOCKS.FULFILLMENTS],
}
const FILE = 'CANCELLED-LABEL-FILE'
const ENTRY_KEYS = [
  'cancelled_at',
  'cancelled_by_id',
  'carrier_service_id',
  'id',
  'label_type',
  'reason',
  'tracking',
  'tracking_number',
]

const rowOf = async (c: PoolClient, id: string) => {
  const { rows } = await c.query(`SELECT * FROM shipping.shipments WHERE id = $1`, [id])
  const { updated_at: _updated, ...row } = rows[0] ?? {}
  return row
}

const cancelledOf = async (c: PoolClient, shipment_id: string) =>
  (
    await c.query(
      `SELECT tracking_number, reason, cancelled_by_id
         FROM shipping.cancelled_labels
        WHERE shipment_id = $1
        ORDER BY cancelled_at, id`,
      [shipment_id]
    )
  ).rows

const scansOf = async (c: PoolClient, shipment_id: string) =>
  (
    await c.query(
      `SELECT id, status, time, cancelled_label_id
         FROM shipping.tracking WHERE shipment_id = $1 ORDER BY time, id`,
      [shipment_id]
    )
  ).rows

const holdsNoFile = (body: unknown) => {
  const text = JSON.stringify(body)
  for (const form of [
    FILE,
    Buffer.from(FILE).toString('base64'),
    Buffer.from(FILE).toString('hex'),
  ]) {
    assert.ok(!text.includes(form), 'the label bytes reached the view')
  }
}

const refusedBy = (res: { status: number; body: unknown; text: string }, status: number) => {
  assert.equal(res.status, status, res.text)
  const body = res.body as { success?: boolean; error?: { message?: unknown } }
  assert.equal(body.success, false, `not a refusal of the route: ${res.text}`)
  assert.equal(typeof body.error?.message, 'string', res.text)
}

async function aSale(c: PoolClient) {
  const customer = await aUser(c)
  const staff = await anAdmin(c)
  const order = await anOrder(c, customer, { direction: 'sale' })
  return { customer, staff, order }
}

async function aLabelledSale(c: PoolClient) {
  const sale = await aSale(c)
  const shipment = await aShipment(c, sale.order)
  await c.query(
    `UPDATE shipping.shipments SET label = convert_to($2, 'UTF8'), label_type = 'Generated'
      WHERE id = $1`,
    [shipment.id, FILE]
  )
  return { ...sale, shipment }
}

const customerOf = (user: { id: string; email: string; name: string }) => ({
  ...user,
  role: 'user',
})

test('a new number on POST /api/shipments/:id/tracking retires the live one as edited', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, order } = await aSale(c)
      const shipment = await aShipment(c, order, { method: 'DROPSHIP' })
      const next = `${shipment.tracking_number}2`

      const res = await asAdmin(staff, () =>
        request(app).post(`/api/shipments/${shipment.id}/tracking`).send({ tracking_number: next })
      )

      assert.equal(res.status, 200, res.text)
      assert.deepEqual(await cancelledOf(c, shipment.id), [
        { tracking_number: shipment.tracking_number, reason: 'edited', cancelled_by_id: staff.id },
      ])
      assert.equal((await rowOf(c, shipment.id)).tracking_number, next)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('the same number on POST /api/shipments/:id/tracking writes no cancelled label and changes no column', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, order } = await aSale(c)
      const shipment = await aShipment(c, order, { method: 'DROPSHIP' })
      const before = await rowOf(c, shipment.id)

      const res = await asAdmin(staff, () =>
        request(app)
          .post(`/api/shipments/${shipment.id}/tracking`)
          .send({ tracking_number: shipment.tracking_number })
      )

      assert.equal(res.status, 200, res.text)
      assert.deepEqual(await cancelledOf(c, shipment.id), [])
      assert.deepEqual(await rowOf(c, shipment.id), before)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a first number on POST /api/shipments/:id/tracking writes no cancelled label', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, order } = await aSale(c)
      const shipment = await anUnlabelledShipment(c, order, { method: 'DROPSHIP' })
      const first = `7943${shipment.id.replace(/-/g, '').slice(0, 8)}`

      const res = await asAdmin(staff, () =>
        request(app).post(`/api/shipments/${shipment.id}/tracking`).send({ tracking_number: first })
      )

      assert.equal(res.status, 200, res.text)
      assert.deepEqual(await cancelledOf(c, shipment.id), [])
      assert.equal((await rowOf(c, shipment.id)).tracking_number, first)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('POST /api/shipments/:id/label on a Cancelled row that holds a number retires it as cancelled before the buy, with no void', async () => {
  await inPinnedTransaction(
    async (c) => {
      const staff = await anAdmin(c)
      const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
      const shipment = await aShipment(c, order)
      await c.query(
        `UPDATE shipping.shipments
          SET shipping_status = 'Cancelled', label = convert_to($2, 'UTF8'), label_type = 'Generated'
        WHERE id = $1`,
        [shipment.id, FILE]
      )

      await asAdmin(staff, () => request(app).post(`/api/shipments/${shipment.id}/label`).send({}))

      assert.deepEqual(await cancelledOf(c, shipment.id), [
        {
          tracking_number: shipment.tracking_number,
          reason: 'cancelled',
          cancelled_by_id: staff.id,
        },
      ])
      assert.equal((await rowOf(c, shipment.id)).tracking_number, null)
      assert.ok(
        !carrierCalls.includes('cancelLabel'),
        'the carrier was asked to void a cancelled label'
      )
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('POST /api/shipments/:id/label on a live label is refused with 409 and retires nothing', async () => {
  await inPinnedTransaction(
    async (c) => {
      const staff = await anAdmin(c)
      const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
      const shipment = await aShipment(c, order)
      const before = await rowOf(c, shipment.id)

      const res = await asAdmin(staff, () =>
        request(app).post(`/api/shipments/${shipment.id}/label`).send({})
      )

      refusedBy(res, 409)
      assert.deepEqual(await cancelledOf(c, shipment.id), [])
      assert.deepEqual(await rowOf(c, shipment.id), before)
      assert.deepEqual(carrierCalls, [])
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('POST /api/shipping/cancel_label on a shipment with no number answers 409 and writes nothing', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, order } = await aSale(c)
      const shipment = await anUnlabelledShipment(c, order)
      const before = await rowOf(c, shipment.id)

      const res = await asAdmin(staff, () =>
        request(app).post('/api/shipping/cancel_label').send({ shipment_id: shipment.id })
      )

      refusedBy(res, 409)
      assert.deepEqual(carrierCalls, [], 'the carrier was asked to void a label that is not live')
      assert.deepEqual(await rowOf(c, shipment.id), before)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('tracking a cancelled label is refused to a customer, an unassigned employee, an unknown label and a label of another shipment, and nothing changes', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, staff, order, shipment } = await aLabelledSale(c)
      await assignTo(c, 'orders.orders', order.id, (await anEmployee(c)).id)
      const label = await aCancelledLabel(c, shipment, {
        scans: [{ status: 'Label Created', time: '2026-08-01T09:00:00Z' }],
      })
      const other = await aLabelledSale(c)
      const foreign = await aCancelledLabel(c, other.shipment)
      const before = { row: await rowOf(c, shipment.id), scans: await scansOf(c, shipment.id) }
      const track = (label_id: string) =>
        request(app).post(`/api/shipments/${shipment.id}/cancelled_labels/${label_id}/tracking`)

      const byCustomer = await as(customerOf(customer), () => track(label.id))
      assert.equal(byCustomer.status, 403, byCustomer.text)
      assert.equal(byCustomer.body.error, 'Forbidden', byCustomer.text)

      const byStranger = await as(await anEmployee(c), () => track(label.id), 'employee')
      refusedBy(byStranger, 403)

      refusedBy(await asAdmin(staff, () => track(anUnknownId())), 404)
      refusedBy(await asAdmin(staff, () => track(foreign.id)), 404)

      assert.deepEqual(
        { row: await rowOf(c, shipment.id), scans: await scansOf(c, shipment.id) },
        before
      )
      assert.deepEqual(carrierCalls, [], 'a refused request reached the carrier')
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('staff see each cancelled label oldest first, with its own scans and without its file', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledSale(c)
      await someScans(c, shipment.id, [
        { status: 'Label Created', location: 'Reno, NV', time: '2026-09-01T09:00:00Z' },
      ])
      const newer = await aCancelledLabel(c, shipment, {
        reason: 'relabelled',
        label: FILE,
        label_type: 'Generated',
        cancelled_at: '2026-08-20T10:00:00Z',
      })
      const older = await aCancelledLabel(c, shipment, {
        reason: 'cancelled',
        label: FILE,
        label_type: 'Generated',
        cancelled_at: '2026-08-01T10:00:00Z',
        scans: [
          { status: 'Picked Up', time: '2026-08-02T11:00:00Z' },
          { status: 'Label Created', time: '2026-08-01T11:00:00Z' },
        ],
      })

      const res = await asAdmin(staff, () => request(app).get(`/api/shipments/${shipment.id}`))

      assert.equal(res.status, 200, res.text)
      const entries = res.body.cancelled_labels as Record<string, unknown>[]
      assert.deepEqual(
        entries.map((e) => e.id),
        [older.id, newer.id],
        'the cancelled labels are not oldest first'
      )
      assert.deepEqual(Object.keys(entries[0]!).sort(), ENTRY_KEYS)
      const { cancelled_at, tracking, ...first } = entries[0]!
      assert.deepEqual(first, {
        id: older.id,
        tracking_number: older.tracking_number,
        label_type: 'Generated',
        carrier_service_id: shipment.carrier_service_id,
        reason: 'cancelled',
        cancelled_by_id: TEST_ACTOR.id,
      })
      assert.equal(new Date(cancelled_at as string).toISOString(), '2026-08-01T10:00:00.000Z')
      assert.deepEqual(
        (tracking as { status: string }[]).map((s) => s.status),
        ['Label Created', 'Picked Up']
      )
      assert.deepEqual(entries[1]!.tracking, [])
      assert.deepEqual(
        (res.body.tracking as { status: string }[]).map((s) => s.status),
        ['Label Created'],
        'the live tracking holds a scan of a cancelled label'
      )
      assert.equal(res.body.label_cancelled, true)
      assert.equal(res.body.cancelled_label_moving, true)
      holdsNoFile(res.body)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('the customer sees no cancelled label, that the label was cancelled, and not that it moves', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, shipment } = await aLabelledSale(c)
      const label = await aCancelledLabel(c, shipment, {
        reason: 'cancelled',
        label: FILE,
        scans: [{ status: 'Picked Up', time: '2026-08-02T11:00:00Z' }],
      })

      const res = await as(customerOf(customer), () =>
        request(app).get(`/api/shipments/${shipment.id}`)
      )

      assert.equal(res.status, 200, res.text)
      assert.deepEqual(res.body.cancelled_labels, [])
      assert.equal(res.body.label_cancelled, true)
      assert.equal(res.body.cancelled_label_moving, false)
      assert.deepEqual(res.body.tracking, [], 'the customer sees a scan of a cancelled label')
      assert.ok(!res.text.includes(label.tracking_number), 'the customer sees a cancelled number')
      holdsNoFile(res.body)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('an edited label alone is not a cancelled label to staff or customer', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, staff, shipment } = await aLabelledSale(c)
      await aCancelledLabel(c, shipment, { reason: 'edited' })

      for (const read of [
        () => asAdmin(staff, () => request(app).get(`/api/shipments/${shipment.id}`)),
        () => as(customerOf(customer), () => request(app).get(`/api/shipments/${shipment.id}`)),
      ]) {
        const res = await read()
        assert.equal(res.status, 200, res.text)
        assert.equal(res.body.label_cancelled, false)
      }
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a cancelled label moves for staff once one of its scans is past Label Created', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledSale(c)
      await aCancelledLabel(c, shipment, {
        scans: [{ status: 'Label Created', time: '2026-08-01T09:00:00Z' }],
      })
      const moving = async () =>
        (await asAdmin(staff, () => request(app).get(`/api/shipments/${shipment.id}`))).body
          .cancelled_label_moving

      assert.equal(await moving(), false)
      await aCancelledLabel(c, shipment, {
        scans: [{ status: 'Picked Up', time: '2026-08-03T09:00:00Z' }],
      })
      assert.equal(await moving(), true)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test("the customer's order after a cancel carries no tracking number and no label file", async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, staff, order, shipment } = await aLabelledSale(c)

      await runWithActor(staff.id, () =>
        operations.cancelLabel({ shipment_id: shipment.id }, async () => {})
      )

      const res = await as(customerOf(customer), () => request(app).get(`/api/orders/${order.id}`))
      assert.equal(res.status, 200, res.text)
      const parcel = (res.body.shipments as { id: string }[]).find((s) => s.id === shipment.id)
      assert.ok(parcel, 'the order does not list the shipment')
      assert.deepEqual(
        [
          (parcel as { tracking_number?: unknown }).tracking_number,
          (parcel as { label?: unknown }).label,
        ],
        [null, null]
      )
      assert.ok(
        !res.text.includes(shipment.tracking_number),
        'the order shows the cancelled number'
      )
      holdsNoFile(res.body)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a number edit that commits while POST /api/shipping/cancel_label waits for the void answers 409, and the edit stands', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledSale(c)
      const edited = `${shipment.tracking_number}7`
      const voided: string[] = []
      doors.cancelLabel = async (
        _carrier: string,
        _client: unknown,
        input: { trackingNumber: string }
      ) => {
        voided.push(input.trackingNumber)
        await runWithActor(staff.id, () => shipmentActions.recordTracking(shipment.id, edited))
      }

      const res = await asAdmin(staff, () =>
        request(app).post('/api/shipping/cancel_label').send({ shipment_id: shipment.id })
      )

      refusedBy(res, 409)
      assert.deepEqual(voided, [shipment.tracking_number])
      assert.deepEqual(await cancelledOf(c, shipment.id), [
        { tracking_number: shipment.tracking_number, reason: 'edited', cancelled_by_id: staff.id },
      ])
      const row = await rowOf(c, shipment.id)
      assert.deepEqual([row.tracking_number, row.shipping_status], [edited, 'Label Created'])
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('POST /api/shipments/:id/tracking writes the shipment its URL names, whichever of the order it is', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, order } = await aSale(c)
      const first = await aShipment(c, order, { method: 'DROPSHIP' })
      const second = await aShipment(c, order, { fulfillment_id: first.fulfillment_id })

      for (const [target, other] of [
        [second, first],
        [first, second],
      ] as const) {
        await c.query(`UPDATE orders.orders SET tracking_updated = false WHERE id = $1`, [order.id])
        const otherBefore = await rowOf(c, other.id)
        const next = `${target.tracking_number}2`

        const res = await asAdmin(staff, () =>
          request(app).post(`/api/shipments/${target.id}/tracking`).send({ tracking_number: next })
        )

        assert.equal(res.status, 200, res.text)
        assert.equal(
          (await rowOf(c, target.id)).tracking_number,
          next,
          'the named shipment kept its number'
        )
        assert.deepEqual(await cancelledOf(c, target.id), [
          { tracking_number: target.tracking_number, reason: 'edited', cancelled_by_id: staff.id },
        ])
        assert.deepEqual(
          await rowOf(c, other.id),
          otherBefore,
          'the other shipment of the order changed'
        )
        const { rows } = await c.query(`SELECT tracking_updated FROM orders.orders WHERE id = $1`, [
          order.id,
        ])
        assert.equal(rows[0]?.tracking_updated, true)
      }
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})
