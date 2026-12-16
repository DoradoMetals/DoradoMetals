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
import * as tracking from '#db/shipping/tracking/repo.ts'

const inRollback = rollbackIn({ lock: [LOCKS.ORDERS, LOCKS.FULFILLMENTS] })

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

const scansOf = async (c: PoolClient, shipment_id: string) =>
  (
    await c.query<{ status: string; cancelled_label_id: string | null; time: Date }>(
      `SELECT status, cancelled_label_id, time FROM shipping.tracking
        WHERE shipment_id = $1 ORDER BY time, id`,
      [shipment_id]
    )
  ).rows.map((s) => [s.status, s.cancelled_label_id, s.time.toISOString()])

async function aShipmentWithTwoLabels(c: PoolClient) {
  const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
  const shipment = await aShipment(c, order)
  await someScans(c, shipment.id, [{ status: 'Label Created', time: '2026-01-05T09:00:00Z' }])
  const label = await aCancelledLabel(c, shipment, {
    scans: [{ status: 'Picked up', time: '2026-01-01T09:00:00Z' }],
  })
  return { shipment, label }
}

test('replace writes the scans of the live label in one statement and leaves the scans of a cancelled label', async () => {
  await inRollback(async (c: PoolClient) => {
    const { shipment, label } = await aShipmentWithTwoLabels(c)

    const written = await tracking.replace(
      [
        { status: 'In transit', location: 'Dallas, TX', date: '2026-01-06T09:00:00Z' },
        { status: 'Delivered', location: 'Houston, TX', date: '2026-01-07T09:00:00Z' },
      ],
      shipment.id,
      null,
      c
    )

    assert.equal(written, 2)
    assert.deepEqual(await scansOf(c, shipment.id), [
      ['Picked up', label.id, '2026-01-01T09:00:00.000Z'],
      ['In transit', null, '2026-01-06T09:00:00.000Z'],
      ['Delivered', null, '2026-01-07T09:00:00.000Z'],
    ])
  })
})

test('replace writes the scans of one cancelled label and leaves the live scans and the other labels', async () => {
  await inRollback(async (c: PoolClient) => {
    const { shipment, label } = await aShipmentWithTwoLabels(c)
    const other = await aCancelledLabel(c, shipment, {
      scans: [{ status: 'Label Created', time: '2026-01-02T09:00:00Z' }],
    })

    await tracking.replace(
      [{ status: 'Delivered', location: 'Houston, TX', date: '2026-01-03T09:00:00Z' }],
      shipment.id,
      label.id,
      c
    )

    assert.deepEqual(await scansOf(c, shipment.id), [
      ['Label Created', other.id, '2026-01-02T09:00:00.000Z'],
      ['Delivered', label.id, '2026-01-03T09:00:00.000Z'],
      ['Label Created', null, '2026-01-05T09:00:00.000Z'],
    ])
  })
})
