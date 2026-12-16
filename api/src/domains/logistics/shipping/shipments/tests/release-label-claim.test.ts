import { test, afterAll, afterEach } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as, asAdmin, anonymous } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { recordStatements } from '#shared/testing/statement-log.ts'
import { anEmployee, assignTo } from '#shared/testing/roles.ts'
import { answers, fedexStub, labelBody, timesOut } from '#shared/testing/fedex-stub.ts'
import type { FedexStub } from '#shared/testing/fedex-stub.ts'
import { aParcelToLabel, shipmentRowOf } from '#shared/testing/parcel-to-label.ts'
import { anUnknownId } from '#shared/testing/builders/index.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

let stub: FedexStub | null = null
const carrier = (options: Parameters<typeof fedexStub>[0] = {}) => (stub = fedexStub(options))

afterEach(() => {
  stub?.stop()
  stub = null
})

const OPTS = {
  actor: TEST_ACTOR.id,
  lock: [LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS, LOCKS.FULFILLMENTS],
}
const NUMBER = '794600000002'

const claimed = async (c: PoolClient, status: string | null, tracking_number: string | null) => {
  const parcel = await aParcelToLabel(c)
  await c.query(
    `UPDATE shipping.shipments SET shipping_status = $2, tracking_number = $3 WHERE id = $1`,
    [parcel.shipment_id, status, tracking_number]
  )
  return parcel
}

const release = (id: string) => request(app).post(`/api/shipments/${id}/label/release`).send()
const buy = (id: string) => request(app).post(`/api/shipments/${id}/label`).send({})

test('staff release a claimed shipment: 200 with the shipment row and an empty status; a second call answers 409', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await claimed(c, 'Label Pending', null)
      const calls = carrier()
      const before = await shipmentRowOf(c, parcel.shipment_id)

      const released = await asAdmin(parcel.staff, () => release(parcel.shipment_id))

      assert.equal(released.status, 200, released.text)
      const after = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual(after, { ...before, shipping_status: null })
      assert.equal(released.body.id, parcel.shipment_id)
      assert.equal(released.body.shipping_status, null)
      assert.equal(released.body.tracking_number, null)
      assert.equal(released.body.carrier_service_id, parcel.carrier_service_id)
      assert.equal(released.body.package_id, parcel.package_id)

      const again = await asAdmin(parcel.staff, () => release(parcel.shipment_id))

      assert.equal(again.status, 409, again.text)
      assert.deepEqual(await shipmentRowOf(c, parcel.shipment_id), after)
      assert.deepEqual(Object.values(calls.calls), [0, 0, 0, 0, 0], 'a release asked the carrier')
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

const REFUSED: [string, string | null, string | null][] = [
  ['a tracking number', 'Label Pending', NUMBER],
  ['an empty status', null, null],
  ['the status Label Created', 'Label Created', NUMBER],
  ['the status Cancelled and no tracking number', 'Cancelled', null],
]

for (const [what, status, tracking] of REFUSED) {
  test(`a shipment with ${what} is not released: 409 and the row is what it was`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await claimed(c, status, tracking)
        const before = await shipmentRowOf(c, parcel.shipment_id)

        const res = await asAdmin(parcel.staff, () => release(parcel.shipment_id))

        assert.equal(res.status, 409, res.text)
        assert.deepEqual(await shipmentRowOf(c, parcel.shipment_id), before)
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

test('an employee the order is assigned to releases a claimed shipment', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await claimed(c, 'Label Pending', null)
      const employee = await anEmployee(c)
      await assignTo(c, 'orders.orders', parcel.order_id, employee.id)

      const res = await as(employee, () => release(parcel.shipment_id), 'employee')

      assert.equal(res.status, 200, res.text)
      assert.equal((await shipmentRowOf(c, parcel.shipment_id)).shipping_status, null)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a customer, a visitor and an employee the order is not assigned to get what the label route answers, and the row is what it was', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await claimed(c, 'Label Pending', null)
      const stranger = await anEmployee(c)
      const before = await shipmentRowOf(c, parcel.shipment_id)
      const callers: [string, <T>(fn: () => Promise<T>) => Promise<T>][] = [
        ['a customer', (fn) => as({ ...parcel.customer, role: 'user' }, fn, 'user')],
        ['a visitor', (fn) => anonymous(fn)],
        ['an unassigned employee', (fn) => as(stranger, fn, 'employee')],
      ]

      for (const [who, act] of callers) {
        const asked = await act(() => buy(parcel.shipment_id))
        const released = await act(() => release(parcel.shipment_id))

        assert.ok(asked.status >= 400 && asked.status < 500, `${who} reached the label route`)
        assert.equal(
          released.status,
          asked.status,
          `${who} is answered another way than the label route`
        )
        assert.deepEqual(await shipmentRowOf(c, parcel.shipment_id), before)

        const askedBad = await act(() => buy('not-an-id'))
        const releasedBad = await act(() => release('not-an-id'))
        assert.equal(
          releasedBad.status,
          askedBad.status,
          `${who} is answered by the id check before the guard`
        )
      }
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a malformed id answers 400 and an unknown id 404', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await claimed(c, 'Label Pending', null)
      const before = await shipmentRowOf(c, parcel.shipment_id)

      const malformed = await asAdmin(parcel.staff, () => release('not-an-id'))
      const unknown = await asAdmin(parcel.staff, () => release(anUnknownId()))

      assert.equal(malformed.status, 400, malformed.text)
      assert.equal(unknown.status, 404, unknown.text)
      assert.deepEqual(await shipmentRowOf(c, parcel.shipment_id), before)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a claim kept by an unknown purchase result is released by staff and the shipment is bought again', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      const bought = carrier({
        tracking: NUMBER,
        replies: { label: [timesOut(), answers(labelBody(NUMBER))] },
      })

      const first = await asAdmin(parcel.staff, () => buy(parcel.shipment_id))
      assert.ok(first.status >= 500, first.text)
      const blocked = await asAdmin(parcel.staff, () => buy(parcel.shipment_id))
      assert.equal(blocked.status, 409, blocked.text)

      const released = await asAdmin(parcel.staff, () => release(parcel.shipment_id))
      assert.equal(released.status, 200, released.text)
      const again = await asAdmin(parcel.staff, () => buy(parcel.shipment_id))

      assert.equal(again.status, 200, again.text)
      assert.equal(bought.calls.label, 2)
      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual([row.tracking_number, row.shipping_status], [NUMBER, 'Label Created'])
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('the release is one UPDATE of the shipment that names the empty tracking number and returns the row', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await claimed(c, 'Label Pending', null)
      const log: string[] = []
      const values: unknown[][] = []
      const stop = recordStatements(log, [], values)
      let res
      try {
        res = await asAdmin(parcel.staff, () => release(parcel.shipment_id))
      } finally {
        stop()
      }

      assert.equal(res.status, 200, res.text)
      const updates = log
        .map((sql, at) => ({ sql, params: values[at] ?? [] }))
        .filter(({ sql }) => /UPDATE\s+shipping\.shipments/i.test(sql))
      assert.equal(updates.length, 1, `${updates.length} statements wrote the shipment`)
      const { sql, params } = updates[0]!
      assert.match(sql, /\btracking_number\s+IS\s+NULL\b/i)
      assert.match(sql, /\bRETURNING\b/i)
      assert.ok(
        /Label Pending/.test(sql) || params.includes('Label Pending'),
        'the statement does not match on the status Label Pending'
      )
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})
