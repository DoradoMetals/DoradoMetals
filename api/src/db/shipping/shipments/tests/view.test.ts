import { test, afterAll, beforeAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { LOCKS } from '#shared/testing/locks.ts'
import { rollbackIn } from '#shared/testing/rollback.ts'
import {
  aUser,
  anOrder,
  aShipment,
  aCancelledLabel,
  someScans,
} from '#shared/testing/builders/index.ts'
import * as shipments from '#db/shipping/shipments/repo.ts'
import { ShipmentViewFacts } from '@dorado/contracts'

beforeAll(async () => {
  assert.equal(
    new Date().getTimezoneOffset(),
    0,
    'these tests require TZ=UTC - run them with `pnpm --filter @dorado/api test`'
  )
})
afterAll(async () => {
  await pool.end()
})

const inRollback = rollbackIn({ lock: [LOCKS.ORDERS, LOCKS.FULFILLMENTS] })

test('the shipment view parses through ShipmentViewFacts', async () => {
  await inRollback(async (c: PoolClient) => {
    const user = await aUser(c)
    const order = await anOrder(c, user, { direction: 'purchase' })
    const built = await aShipment(c, order)

    const [view] = await shipments.view(built.id, null, c)
    assert.ok(view, 'the view read nothing back')
    ShipmentViewFacts.parse(view)

    assert.equal(view.shipment.id, built.id)
    assert.equal(view.service?.id, built.carrier_service_id, 'the service did not nest')
    assert.equal(view.package?.id, built.package_id, 'the package did not nest')
    assert.equal(view.carrier_id, view.service?.carrier_id, "carrier_id is not the service's")
    assert.equal(view.carrier_pickup, null)
    assert.equal(view.handoff_at, null)
    assert.deepEqual(view.tracking, [])
    assert.ok(!('label' in view.shipment), 'the label bytes reached a read shape')
  })
})

test('the scans nest by table, in scan order, as UTC strings', async () => {
  await inRollback(async (c: PoolClient) => {
    const user = await aUser(c)
    const order = await anOrder(c, user, { direction: 'purchase' })
    const built = await aShipment(c, order)

    await someScans(c, built.id, [
      { status: 'In Transit', location: 'Dallas TX', time: '2026-09-02T10:00:00Z' },
      { status: 'Picked Up', location: 'Austin TX', time: '2026-09-01T09:00:00Z' },
    ])

    const [view] = await shipments.view(built.id, null, c)
    assert.ok(view)
    assert.deepEqual(
      view.tracking.map((t) => t.status),
      ['Picked Up', 'In Transit'],
      'the scans are not in scan order'
    )
    assert.equal(view.tracking[0]!.scan_time, '2026-09-01T09:00:00.000Z')
  })
})

test('cancelled labels nest oldest first with their own scans, and the live tracking holds only the live scans', async () => {
  await inRollback(async (c: PoolClient) => {
    const user = await aUser(c)
    const order = await anOrder(c, user, { direction: 'purchase' })
    const built = await aShipment(c, order)
    await someScans(c, built.id, [
      { status: 'Label Created', location: 'Reno NV', time: '2026-09-03T09:00:00Z' },
    ])
    const newer = await aCancelledLabel(c, built, {
      reason: 'relabelled',
      label: 'VIEW-LABEL-FILE',
      label_type: 'Generated',
      cancelled_at: '2026-09-02T00:00:00Z',
    })
    const older = await aCancelledLabel(c, built, {
      reason: 'cancelled',
      label: 'VIEW-LABEL-FILE',
      label_type: 'Generated',
      cancelled_at: '2026-09-01T00:00:00Z',
      scans: [
        { status: 'Picked Up', location: 'Reno NV', time: '2026-09-01T12:00:00Z' },
        { status: 'Label Created', location: 'Reno NV', time: '2026-09-01T09:00:00Z' },
      ],
    })

    const [view] = await shipments.view(built.id, null, c)
    assert.ok(view, 'the view read nothing back')
    ShipmentViewFacts.parse(view)

    assert.deepEqual(
      view.tracking.map((t) => t.status),
      ['Label Created'],
      'a scan of a cancelled label reached the live tracking'
    )
    assert.deepEqual(
      view.cancelled_labels.map((l) => [l.id, l.tracking_number, l.reason]),
      [
        [older.id, older.tracking_number, 'cancelled'],
        [newer.id, newer.tracking_number, 'relabelled'],
      ],
      'the cancelled labels are not oldest first'
    )
    assert.deepEqual(
      view.cancelled_labels[0]!.tracking.map((t) => t.status),
      ['Label Created', 'Picked Up'],
      'the scans of a cancelled label are not its own, in scan order'
    )
    assert.deepEqual(view.cancelled_labels[1]!.tracking, [])
    assert.ok(!('label' in view.cancelled_labels[0]!), 'the label bytes reached a read shape')
    const text = JSON.stringify(view)
    for (const form of ['utf8', 'base64', 'hex'] as const) {
      const bytes = Buffer.from('VIEW-LABEL-FILE').toString(form)
      assert.ok(!text.includes(bytes), `the label bytes reached the view as ${form}`)
    }
  })
})

test("reading by order answers every parcel the order's fulfillment links", async () => {
  await inRollback(async (c: PoolClient) => {
    const user = await aUser(c)
    const order = await anOrder(c, user, { direction: 'purchase' })
    const built = await aShipment(c, order)

    const forOrder = await shipments.view(null, order.id, c)
    assert.deepEqual(
      forOrder.map((v) => v.shipment.id),
      [built.id]
    )
  })
})
