import { test, afterAll, afterEach } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { mailOf } from '#shared/testing/order-mail.ts'
import { fedexStub } from '#shared/testing/fedex-stub.ts'
import type { FedexStub } from '#shared/testing/fedex-stub.ts'
import { aParcelToLabel, shipmentRowOf } from '#shared/testing/parcel-to-label.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

let stub: FedexStub | null = null

afterEach(() => {
  stub?.stop()
  stub = null
})

const OPTS = {
  actor: TEST_ACTOR.id,
  lock: [LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS, LOCKS.FULFILLMENTS],
}

const track = (shipment_id: string) =>
  request(app).post('/api/shipping/get_tracking').send({ shipment_id })

const scansOf = async (c: Parameters<typeof shipmentRowOf>[0], shipment_id: string) =>
  (await c.query(`SELECT * FROM shipping.tracking WHERE shipment_id = $1`, [shipment_id])).rows

for (const status of [null, 'Label Pending']) {
  for (const viewer of ['staff', 'the customer']) {
    test(`get_tracking for ${viewer} on a shipment with no tracking number and the status ${status ?? 'empty'} answers the view and asks the carrier nothing`, async () => {
      await inPinnedTransaction(
        async (c) => {
          const parcel = await aParcelToLabel(c)
          await c.query(`UPDATE shipping.shipments SET shipping_status = $2 WHERE id = $1`, [
            parcel.shipment_id,
            status,
          ])
          const carrier = (stub = fedexStub())
          const before = {
            row: await shipmentRowOf(c, parcel.shipment_id),
            scans: await scansOf(c, parcel.shipment_id),
          }

          const res =
            viewer === 'staff'
              ? await asAdmin(parcel.staff, () => track(parcel.shipment_id))
              : await as({ ...parcel.customer, role: 'user' }, () => track(parcel.shipment_id))

          assert.equal(res.status, 200, res.text)
          assert.equal(res.body.shipment?.id, parcel.shipment_id, 'the answer is not the view')
          assert.deepEqual(Object.values(carrier.calls), [0, 0, 0, 0, 0], 'the carrier was asked')
          assert.deepEqual(
            {
              row: await shipmentRowOf(c, parcel.shipment_id),
              scans: await scansOf(c, parcel.shipment_id),
            },
            before
          )
          assert.deepEqual(await mailOf(c, parcel.order_id, parcel.customer.email), {
            recorded: 0,
            delivered: 0,
          })
        },
        { actor: OPTS.actor, lock: OPTS.lock }
      )
    })
  }
}

test('get_tracking on a shipment with a tracking number asks the carrier', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      await c.query(
        `UPDATE shipping.shipments SET tracking_number = '794600000005', shipping_status = 'Label Created' WHERE id = $1`,
        [parcel.shipment_id]
      )
      const carrier = (stub = fedexStub())

      const res = await asAdmin(parcel.staff, () => track(parcel.shipment_id))

      assert.equal(res.status, 200, res.text)
      assert.equal(carrier.calls.tracking, 1)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})
