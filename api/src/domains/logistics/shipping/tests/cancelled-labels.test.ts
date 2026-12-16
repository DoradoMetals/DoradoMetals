import { test, afterAll, beforeEach, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { mailOf } from '#shared/testing/order-mail.ts'
import { runWithActor } from '#shared/http/actor.ts'
import { Conflict, statusOfDomainError } from '#shared/errors.ts'
import withTransaction from '#shared/db/withTransaction.ts'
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
import { afterStatement, recordStatements, transactionsIn } from '#shared/testing/statement-log.ts'
import * as operations from '#logistics/shipping/operations/service.ts'
import * as labels from '#logistics/shipping/labels.ts'
import * as shipmentService from '#logistics/shipping/shipments/service.ts'
import * as shipmentView from '#logistics/shipping/shipments/view.ts'
import * as rules from '#logistics/shipping/rules.ts'
import * as relabel from '#logistics/shipping/relabel.ts'
import * as shipmentActions from '#logistics/shipping/shipments/actions.service.ts'
import * as emails from '#documents/emails/service.ts'
import * as orders from '#orders/service.ts'
import * as shipmentsRepo from '#db/shipping/shipments/repo.ts'
import * as fulfillmentLinks from '#db/fulfillments/shipments/repo.ts'
import type { ParsedTracking } from '#providers/fedex/utils/parsing.ts'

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

afterAll(async () => {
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
const FILE = 'LABEL-FILE-ONE'

const rowOf = async (c: PoolClient, id: string) => {
  const { rows } = await c.query(`SELECT * FROM shipping.shipments WHERE id = $1`, [id])
  const { updated_at: _updated, ...row } = rows[0] ?? {}
  return row
}

const cancelledOf = async (c: PoolClient, shipment_id: string) =>
  (
    await c.query(
      `SELECT tracking_number, encode(label, 'escape') AS label, label_type,
              carrier_service_id, reason, cancelled_by_id
         FROM shipping.cancelled_labels
        WHERE shipment_id = $1
        ORDER BY cancelled_at, id`,
      [shipment_id]
    )
  ).rows

const scansOf = async (c: PoolClient, shipment_id: string) =>
  (
    await c.query(`SELECT * FROM shipping.tracking WHERE shipment_id = $1 ORDER BY time, id`, [
      shipment_id,
    ])
  ).rows

const liveScansOf = async (c: PoolClient, shipment_id: string) =>
  (await scansOf(c, shipment_id)).filter((s) => s.cancelled_label_id === null)

const labelScansOf = async (c: PoolClient, shipment_id: string, label_id: string) =>
  (await scansOf(c, shipment_id)).filter((s) => s.cancelled_label_id === label_id)

async function aLabelledParcel(c: PoolClient, direction: 'purchase' | 'sale' = 'sale') {
  const customer = await aUser(c)
  const staff = await anAdmin(c)
  const order = await anOrder(c, customer, { direction })
  const shipment = await aShipment(c, order)
  await c.query(
    `UPDATE shipping.shipments SET label = convert_to($2, 'UTF8'), label_type = 'Generated'
      WHERE id = $1`,
    [shipment.id, FILE]
  )
  return { customer, staff, order, shipment }
}

const voids = () => {
  const asked: string[] = []
  return {
    asked,
    cancel: async (tracking_number: string) => {
      asked.push(tracking_number)
    },
  }
}

const bought = (c: PoolClient, id: string, tracking_number: string) =>
  shipmentsRepo.update(
    id,
    {
      tracking_number,
      label: Buffer.from('LABEL-FILE-TWO'),
      label_type: 'Generated',
      shipping_status: 'Label Created',
    },
    c
  )

const scanned = (
  scans: { status: string; date: string }[],
  latestStatus = scans.at(-1)?.status ?? 'Status Unknown'
): ParsedTracking => ({
  estimatedDeliveryTime: '2026-09-12T12:00:00',
  scanEvents: scans.map((s) => ({ ...s, location: 'Memphis, TN' })),
  latestStatus,
  deliveredAt: latestStatus === 'Delivered' ? (scans.at(-1)?.date ?? null) : null,
})

test('cancel_label retires the live label: the number, file, type and service move to a cancelled label and the shipment is Cancelled with none', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledParcel(c)
      const carrier = voids()

      await runWithActor(staff.id, () =>
        operations.cancelLabel({ shipment_id: shipment.id }, carrier.cancel)
      )

      assert.deepEqual(
        carrier.asked,
        [shipment.tracking_number],
        'the live number was not voided once'
      )
      assert.deepEqual(await cancelledOf(c, shipment.id), [
        {
          tracking_number: shipment.tracking_number,
          label: FILE,
          label_type: 'Generated',
          carrier_service_id: shipment.carrier_service_id,
          reason: 'cancelled',
          cancelled_by_id: staff.id,
        },
      ])
      const row = await rowOf(c, shipment.id)
      assert.deepEqual(
        [row.tracking_number, row.label, row.label_type, row.shipping_status],
        [null, null, null, 'Cancelled'],
        'the shipment kept a live label after the cancel'
      )
      assert.deepEqual(carrierCalls, [])
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('cancel_label that the carrier refuses writes no cancelled label and leaves the shipment row as it was', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledParcel(c)
      const before = await rowOf(c, shipment.id)

      await assert.rejects(
        runWithActor(staff.id, () =>
          operations.cancelLabel({ shipment_id: shipment.id }, async () => {
            throw new Error('the carrier refused the void')
          })
        ),
        /the carrier refused the void/
      )

      assert.deepEqual(await cancelledOf(c, shipment.id), [])
      assert.deepEqual(await rowOf(c, shipment.id), before, 'a refused void changed the shipment')
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

for (const held of ['no label', 'only a cancelled label'] as const) {
  test(`cancel_label on a shipment with ${held} is refused with a Conflict, with no void and nothing written`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const staff = await anAdmin(c)
        const order = await anOrder(c, await aUser(c), { direction: 'sale' })
        const shipment = await anUnlabelledShipment(c, order, { shipping_status: 'Label Created' })
        const labelsOf = async () =>
          (
            await c.query(`SELECT * FROM shipping.cancelled_labels WHERE shipment_id = $1`, [
              shipment.id,
            ])
          ).rows
        if (held === 'only a cancelled label') await aCancelledLabel(c, shipment)
        const before = {
          row: await rowOf(c, shipment.id),
          labels: held === 'no label' ? [] : await labelsOf(),
        }
        const carrier = voids()

        await assert.rejects(
          runWithActor(staff.id, () =>
            operations.cancelLabel({ shipment_id: shipment.id }, carrier.cancel)
          ),
          (err: unknown) => {
            assert.ok(err instanceof Conflict, `not a Conflict: ${String(err)}`)
            assert.equal(statusOfDomainError(err), 409)
            return true
          }
        )

        assert.deepEqual(
          carrier.asked,
          [],
          'the carrier was asked to void a label that is not live'
        )
        assert.deepEqual(carrierCalls, [])
        assert.deepEqual({ row: await rowOf(c, shipment.id), labels: await labelsOf() }, before)
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

test('a shipment cancelled with its number on the row: the label route retires that number with no carrier call, then buys', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledParcel(c, 'purchase')
      await c.query(`UPDATE shipping.shipments SET shipping_status = 'Cancelled' WHERE id = $1`, [
        shipment.id,
      ])
      const next = `${shipment.tracking_number}2`
      const atBuy: unknown[] = []
      const buy = async (id: string) => {
        atBuy.push({ id, live: (await rowOf(c, id)).tracking_number })
        await bought(c, id, next)
      }

      await runWithActor(staff.id, () => labels.labelShipment(shipment.id, buy))

      assert.deepEqual(
        atBuy,
        [{ id: shipment.id, live: null }],
        'the buy did not run once, after the old number was retired'
      )
      assert.deepEqual(await cancelledOf(c, shipment.id), [
        {
          tracking_number: shipment.tracking_number,
          label: FILE,
          label_type: 'Generated',
          carrier_service_id: shipment.carrier_service_id,
          reason: 'cancelled',
          cancelled_by_id: staff.id,
        },
      ])
      assert.equal((await rowOf(c, shipment.id)).tracking_number, next)
      assert.deepEqual(carrierCalls, [], 'the carrier was asked to void a cancelled label')
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a cancelled shipment with no number on the row is bought and writes no cancelled label', async () => {
  await inPinnedTransaction(
    async (c) => {
      const staff = await anAdmin(c)
      const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
      const shipment = await anUnlabelledShipment(c, order, { shipping_status: 'Cancelled' })
      const asked: string[] = []

      await runWithActor(staff.id, () =>
        labels.labelShipment(shipment.id, async (id) => {
          asked.push(id)
        })
      )

      assert.deepEqual(asked, [shipment.id])
      assert.deepEqual(await cancelledOf(c, shipment.id), [])
      assert.deepEqual(carrierCalls, [])
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('scans follow their label: a cancel moves the three scans to the cancelled label, and a refresh of the new label keeps them', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledParcel(c)
      await someScans(c, shipment.id, [
        { status: 'Label Created', location: 'Reno, NV', time: '2026-09-01T09:00:00Z' },
        { status: 'Picked Up', location: 'Reno, NV', time: '2026-09-02T09:00:00Z' },
        { status: 'In Transit', location: 'Salt Lake City, UT', time: '2026-09-03T09:00:00Z' },
      ])
      const old = (await scansOf(c, shipment.id)).map((s) => s.id)

      await runWithActor(staff.id, () =>
        operations.cancelLabel({ shipment_id: shipment.id }, voids().cancel)
      )

      const { rows } = await c.query<{ id: string }>(
        `SELECT id FROM shipping.cancelled_labels WHERE shipment_id = $1`,
        [shipment.id]
      )
      assert.equal(rows.length, 1, 'the cancel did not write one cancelled label')
      const label_id = rows[0]!.id
      assert.deepEqual(
        (await labelScansOf(c, shipment.id, label_id)).map((s) => s.id),
        old,
        'the three scans do not carry the cancelled label'
      )
      assert.deepEqual((await shipmentView.getById(shipment.id, true))?.tracking, [])

      const next = `${shipment.tracking_number}2`
      await bought(c, shipment.id, next)
      const asked: (string | null)[] = []
      const view = await operations.getTracking(shipment.id, true, async (s) => {
        asked.push(s.tracking_number)
        return scanned([
          { status: 'Picked Up', date: '2026-09-10T09:00:00Z' },
          { status: 'In Transit', date: '2026-09-11T09:00:00Z' },
        ])
      })

      assert.deepEqual(asked, [next], 'the refresh did not ask for the live number')
      assert.deepEqual(
        view?.tracking.map((s) => [s.status, s.scan_time]),
        [
          ['Picked Up', '2026-09-10T09:00:00.000Z'],
          ['In Transit', '2026-09-11T09:00:00.000Z'],
        ],
        'the live tracking is not the two scans of the new label'
      )
      assert.deepEqual(
        (await labelScansOf(c, shipment.id, label_id)).map((s) => s.id),
        old,
        'the refresh of the new label deleted a scan of the cancelled label'
      )
      assert.deepEqual(
        view?.cancelled_labels.map((l) => l.tracking.map((s) => s.status)),
        [['Label Created', 'Picked Up', 'In Transit']]
      )
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('get_tracking on a shipment that never had a label makes no carrier call, writes nothing, sends no mail and answers the view', async () => {
  await inPinnedTransaction(
    async (c) => {
      const customer = await aUser(c)
      const order = await anOrder(c, customer, { direction: 'purchase' })
      const shipment = await anUnlabelledShipment(c, order, { shipping_status: 'Label Pending' })
      const before = { row: await rowOf(c, shipment.id), scans: await scansOf(c, shipment.id) }
      let asked = 0

      const view = await operations.getTracking(shipment.id, true, async () => {
        asked += 1
        return scanned([{ status: 'In Transit', date: '2026-09-10T09:00:00Z' }])
      })

      assert.equal(asked, 0, 'the carrier was asked to track a shipment with no number')
      assert.deepEqual(carrierCalls, [])
      assert.equal(view?.shipment.id, shipment.id, 'the refresh did not answer the view')
      assert.deepEqual(
        { row: await rowOf(c, shipment.id), scans: await scansOf(c, shipment.id) },
        before
      )
      assert.deepEqual(await mailOf(c, order.id, customer.email), { recorded: 0, delivered: 0 })
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('get_tracking on a shipment whose label was cancelled makes no carrier call and leaves the scans of the cancelled label', async () => {
  await inPinnedTransaction(
    async (c) => {
      const customer = await aUser(c)
      const order = await anOrder(c, customer, { direction: 'purchase' })
      const shipment = await anUnlabelledShipment(c, order, { shipping_status: 'Cancelled' })
      await aCancelledLabel(c, shipment, {
        scans: [
          { status: 'Label Created', time: '2026-09-01T09:00:00Z' },
          { status: 'Picked Up', time: '2026-09-02T09:00:00Z' },
        ],
      })
      const before = {
        row: await rowOf(c, shipment.id),
        scans: await scansOf(c, shipment.id),
        labels: await cancelledOf(c, shipment.id),
      }
      let asked = 0

      const view = await operations.getTracking(shipment.id, false, async () => {
        asked += 1
        return scanned([{ status: 'Delivered', date: '2026-09-04T09:00:00Z' }])
      })

      assert.equal(asked, 0, 'the carrier was asked to track a shipment with no live label')
      assert.deepEqual(carrierCalls, [])
      assert.equal(view?.shipment.id, shipment.id)
      assert.deepEqual(
        {
          row: await rowOf(c, shipment.id),
          scans: await scansOf(c, shipment.id),
          labels: await cancelledOf(c, shipment.id),
        },
        before
      )
      assert.deepEqual(await mailOf(c, order.id, customer.email), { recorded: 0, delivered: 0 })
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('staff track a cancelled label of a scanned shipment the sent mail goes out for: its scans are replaced; the shipment, its live scans and the other cancelled label stay; no mail', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { customer, staff, order, shipment } = await aLabelledParcel(c, 'purchase')
      await c.query(
        `UPDATE shipping.shipments
            SET est_delivery = '2026-09-20T00:00:00Z', shipping_status = 'In Transit'
          WHERE id = $1`,
        [shipment.id]
      )
      await someScans(c, shipment.id, [
        { status: 'Label Created', location: 'Reno, NV', time: '2026-09-05T09:00:00Z' },
        { status: 'In Transit', location: 'Reno, NV', time: '2026-09-06T09:00:00Z' },
      ])
      const tracked = await aCancelledLabel(c, shipment, {
        reason: 'relabelled',
        cancelled_at: '2026-08-01T00:00:00Z',
        scans: [{ status: 'Label Created', time: '2026-08-01T09:00:00Z' }],
      })
      const other = await aCancelledLabel(c, shipment, {
        reason: 'relabelled',
        cancelled_at: '2026-08-15T00:00:00Z',
        scans: [{ status: 'Picked Up', time: '2026-08-15T09:00:00Z' }],
      })
      const before = {
        row: await rowOf(c, shipment.id),
        live: await liveScansOf(c, shipment.id),
        other: await labelScansOf(c, shipment.id, other.id),
      }
      const asked: string[] = []

      const view = await runWithActor(staff.id, () =>
        operations.trackCancelledLabel(
          shipment.id,
          tracked.id,
          true,
          async (label: { tracking_number: string }) => {
            asked.push(label.tracking_number)
            return scanned([
              { status: 'Picked Up', date: '2026-08-02T09:00:00Z' },
              { status: 'Delivered', date: '2026-08-04T09:00:00Z' },
            ])
          }
        )
      )

      assert.deepEqual(
        asked,
        [tracked.tracking_number],
        'the carrier was not asked for that number'
      )
      assert.deepEqual(
        (await labelScansOf(c, shipment.id, tracked.id)).map((s) => s.status),
        ['Picked Up', 'Delivered'],
        'the cancelled label does not hold the two scans the carrier returned'
      )
      assert.deepEqual(
        {
          row: await rowOf(c, shipment.id),
          live: await liveScansOf(c, shipment.id),
          other: await labelScansOf(c, shipment.id, other.id),
        },
        before,
        'tracking a cancelled label changed the shipment, its live scans or another label'
      )
      assert.deepEqual(await mailOf(c, order.id, customer.email), { recorded: 0, delivered: 0 })
      assert.equal(view?.shipment.id, shipment.id, 'the route did not answer the shipment view')
      assert.deepEqual(carrierCalls, [])

      await emails.sendShipmentSent(order.id)
      assert.equal(
        (await mailOf(c, order.id, customer.email)).delivered,
        1,
        'the shipment is not in a state the sent mail goes out for'
      )
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('tracking a cancelled label the shipment does not hold is refused with 404 before any carrier call', async () => {
  await inPinnedTransaction(
    async (c) => {
      const mine = await aLabelledParcel(c)
      const theirs = await aLabelledParcel(c)
      const foreign = await aCancelledLabel(c, theirs.shipment, {
        scans: [{ status: 'Label Created', time: '2026-08-01T09:00:00Z' }],
      })
      const before = await scansOf(c, theirs.shipment.id)
      let asked = 0

      for (const label_id of [foreign.id, anUnknownId()]) {
        await assert.rejects(
          runWithActor(mine.staff.id, () =>
            operations.trackCancelledLabel(mine.shipment.id, label_id, true, async () => {
              asked += 1
              return scanned([{ status: 'Picked Up', date: '2026-08-02T09:00:00Z' }])
            })
          ),
          (err: unknown) => {
            assert.equal(statusOfDomainError(err), 404, String(err))
            return true
          }
        )
      }

      assert.equal(asked, 0, 'the carrier was asked for a label the shipment does not hold')
      assert.deepEqual(await scansOf(c, theirs.shipment.id), before)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('label_cancelled and cancelled_label_moving are decisions over the view facts', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { shipment } = await aLabelledParcel(c)
      const decided = async (isStaff: boolean) => {
        const [facts] = await shipmentsRepo.view(shipment.id, null, c)
        const { label_cancelled, cancelled_label_moving } = rules.shipmentDecisions(facts!, isStaff)
        return { label_cancelled, cancelled_label_moving }
      }

      await aCancelledLabel(c, shipment, {
        reason: 'edited',
        scans: [{ status: 'Label Created', time: '2026-08-01T09:00:00Z' }],
      })
      assert.deepEqual(await decided(true), {
        label_cancelled: false,
        cancelled_label_moving: false,
      })

      await aCancelledLabel(c, shipment, {
        reason: 'cancelled',
        scans: [{ status: 'Label Created', time: '2026-08-02T09:00:00Z' }],
      })
      assert.deepEqual(await decided(true), {
        label_cancelled: true,
        cancelled_label_moving: false,
      })

      await aCancelledLabel(c, shipment, {
        reason: 'edited',
        scans: [{ status: 'Picked Up', time: '2026-08-03T09:00:00Z' }],
      })
      assert.deepEqual(await decided(true), { label_cancelled: true, cancelled_label_moving: true })
      assert.deepEqual(await decided(false), {
        label_cancelled: true,
        cancelled_label_moving: false,
      })
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a shipment that holds a cancelled label is not deleted: the delete is refused with a Conflict and both rows stay', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { shipment } = await aLabelledParcel(c)
      const label = await aCancelledLabel(c, shipment)

      await assert.rejects(
        withTransaction((tx) => shipmentService.remove(shipment.id, tx)),
        (err: unknown) => {
          assert.equal(statusOfDomainError(err), 409, String(err))
          assert.match((err as Error).message, /cancelled label/i)
          return true
        }
      )

      const { rows } = await c.query(
        `SELECT (SELECT count(*)::int FROM shipping.shipments WHERE id = $1) AS shipments,
              (SELECT count(*)::int FROM shipping.cancelled_labels WHERE id = $2) AS labels,
              (SELECT count(*)::int FROM fulfillments.shipments WHERE shipment_id = $1) AS links`,
        [shipment.id, label.id]
      )
      assert.deepEqual(rows[0], { shipments: 1, labels: 1, links: 1 })
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a delete that skips the rule is stopped by the foreign key of the cancelled label', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { shipment } = await aLabelledParcel(c)
      const label = await aCancelledLabel(c, shipment)

      await assert.rejects(
        withTransaction(async (tx) => {
          await fulfillmentLinks.removeByShipment(shipment.id, tx)
          await shipmentsRepo.remove(shipment.id, tx)
        }),
        /cancelled_labels/
      )

      const { rows } = await c.query(
        `SELECT (SELECT count(*)::int FROM shipping.shipments WHERE id = $1) AS shipments,
              (SELECT count(*)::int FROM shipping.cancelled_labels WHERE id = $2) AS labels`,
        [shipment.id, label.id]
      )
      assert.deepEqual(rows[0], { shipments: 1, labels: 1 })
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

const statusAndLiveScans = async (c: PoolClient, id: string) => ({
  status: (await rowOf(c, id)).shipping_status,
  live: await liveScansOf(c, id),
})

test('a cancel that commits while a refresh waits for the carrier: the refresh writes no live scan, the status stays Cancelled, the customer sees no scan', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledParcel(c)
      await someScans(c, shipment.id, [{ status: 'Label Created', time: '2026-09-01T09:00:00Z' }])

      const view = await operations.getTracking(shipment.id, true, async () => {
        await runWithActor(staff.id, () =>
          operations.cancelLabel({ shipment_id: shipment.id }, voids().cancel)
        )
        return scanned([
          { status: 'Picked Up', date: '2026-09-02T09:00:00Z' },
          { status: 'In Transit', date: '2026-09-03T09:00:00Z' },
        ])
      })

      assert.equal(view?.shipment.id, shipment.id, 'the refresh did not answer the view')
      assert.deepEqual(
        await statusAndLiveScans(c, shipment.id),
        { status: 'Cancelled', live: [] },
        'the refresh wrote the scans of a cancelled number as live scans'
      )
      const { rows } = await c.query<{ id: string }>(
        `SELECT id FROM shipping.cancelled_labels WHERE shipment_id = $1`,
        [shipment.id]
      )
      assert.deepEqual(
        (await labelScansOf(c, shipment.id, rows[0]!.id)).map((s) => s.status),
        ['Label Created'],
        'the refresh changed the scans of the cancelled label'
      )
      assert.deepEqual((await shipmentView.getById(shipment.id, false))?.tracking, [])
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a relabel that commits while a refresh of the first number waits: the shipment holds the second number and no scan of the first as a live scan', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { shipment } = await aLabelledParcel(c)
      const next = `${shipment.tracking_number}2`

      await operations.getTracking(shipment.id, true, async () => {
        const live = await shipmentService.getById(shipment.id)
        const buy = async (id: string) => {
          await bought(c, id, next)
        }
        await relabel.relabel([live!], async () => true, buy, buy)
        return scanned([
          { status: 'Picked Up', date: '2026-09-02T09:00:00Z' },
          { status: 'In Transit', date: '2026-09-03T09:00:00Z' },
        ])
      })

      assert.equal((await rowOf(c, shipment.id)).tracking_number, next)
      assert.deepEqual(
        await statusAndLiveScans(c, shipment.id),
        { status: 'Label Created', live: [] },
        'the scans of the first number were written to the second'
      )
      assert.deepEqual((await shipmentView.getById(shipment.id, false))?.tracking, [])
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a number edit that commits while the cancel waits for the void: the cancel is refused with a Conflict and the edit stands', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledParcel(c)
      const edited = `${shipment.tracking_number}7`

      await assert.rejects(
        runWithActor(staff.id, () =>
          operations.cancelLabel({ shipment_id: shipment.id }, async () => {
            await shipmentActions.recordTracking(shipment.id, edited)
          })
        ),
        (err: unknown) => {
          assert.ok(err instanceof Conflict, `not a Conflict: ${String(err)}`)
          return true
        }
      )

      assert.deepEqual(
        (await cancelledOf(c, shipment.id)).map((l) => [l.tracking_number, l.reason]),
        [[shipment.tracking_number, 'edited']],
        'the cancel retired a number the carrier did not void'
      )
      const row = await rowOf(c, shipment.id)
      assert.deepEqual([row.tracking_number, row.shipping_status], [edited, 'Label Created'])
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('the void of a cancel runs with no transaction open, before the one transaction that holds the retire and the status write', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledParcel(c)
      const log: string[] = []
      const via: string[] = []
      const stop = recordStatements(log, via)
      try {
        await runWithActor(staff.id, () =>
          operations.cancelLabel({ shipment_id: shipment.id }, async () => {
            log.push('carrier void')
            via.push('carrier')
          })
        )
      } finally {
        stop()
      }

      const voidAt = log.indexOf('carrier void')
      const retireAt = log.findIndex((sql) =>
        /INSERT\s+INTO\s+shipping\.cancelled_labels/i.test(sql)
      )
      const statusAt = log.findIndex(
        (sql) => /UPDATE\s+shipping\.shipments/i.test(sql) && /shipping_status/.test(sql)
      )
      assert.ok(voidAt >= 0 && retireAt >= 0 && statusAt >= 0, log.join('\n'))
      const spans = transactionsIn(log)
      assert.ok(
        !spans.some(({ from, to }) => from < voidAt && voidAt < to),
        'the void ran inside a transaction'
      )
      const span = spans.find(({ from, to }) => from < retireAt && retireAt < to)
      assert.ok(span, 'the retire ran outside a transaction')
      assert.ok(voidAt < span.from, 'the retire transaction opened before the void')
      assert.ok(
        span.from < statusAt && statusAt < span.to,
        'the status write is not in the transaction of the retire'
      )
      assert.equal(span.ended, 'COMMIT')
      assert.equal(via[span.from], via[retireAt], 'the retire ran on another connection')
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a cancel whose status write fails writes no cancelled label and the row keeps its number', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledParcel(c)
      await someScans(c, shipment.id, [{ status: 'Label Created', time: '2026-09-01T09:00:00Z' }])
      const before = { row: await rowOf(c, shipment.id), scans: await scansOf(c, shipment.id) }
      const failing = afterStatement(
        (sql, { inTransaction }) =>
          inTransaction && /UPDATE\s+shipping\.shipments/i.test(sql) && /shipping_status/.test(sql),
        async () => {
          throw new Error('the status write failed')
        }
      )
      try {
        await assert.rejects(
          runWithActor(staff.id, () =>
            operations.cancelLabel({ shipment_id: shipment.id }, voids().cancel)
          ),
          /the status write failed/
        )
      } finally {
        failing.stop()
      }

      assert.ok(failing.ran(), 'no status write was sent')
      assert.deepEqual(await cancelledOf(c, shipment.id), [])
      assert.deepEqual(
        { row: await rowOf(c, shipment.id), scans: await scansOf(c, shipment.id) },
        before
      )
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('tracking a cancelled label through the carrier door asks for its number through the carrier of its service', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledParcel(c, 'purchase')
      const label = await aCancelledLabel(c, shipment, { reason: 'relabelled' })
      await c.query(`UPDATE shipping.shipments SET carrier_service_id = NULL WHERE id = $1`, [
        shipment.id,
      ])
      const { rows } = await c.query<{ carrier_id: string }>(
        `SELECT carrier_id FROM shipping.services WHERE id = $1`,
        [shipment.carrier_service_id]
      )
      const asked: unknown[] = []
      doors.getTracking = async (carrier_id: string, _client: unknown, input: unknown) => {
        asked.push([carrier_id, input])
        return scanned([{ status: 'Picked Up', date: '2026-08-02T09:00:00Z' }])
      }

      await runWithActor(staff.id, () =>
        operations.trackCancelledLabel(shipment.id, label.id, true)
      )

      assert.deepEqual(asked, [[rows[0]!.carrier_id, { tracking_number: label.tracking_number }]])
      assert.deepEqual(
        (await labelScansOf(c, shipment.id, label.id)).map((s) => s.status),
        ['Picked Up']
      )
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

const LOCKS_SHIPMENT = /\bFROM\s+shipping\.shipments\b[^;()]*\bFOR UPDATE\b/
const WRITES = /\bINSERT\s+INTO\b|\bUPDATE\s+[\w.]+(?:\s+\w+)?\s+SET\b|\bDELETE\s+FROM\b/

const statementsOf = async (run: () => Promise<unknown>): Promise<string[]> => {
  const log: string[] = []
  const stop = recordStatements(log)
  try {
    await run()
  } finally {
    stop()
  }
  return log
}

const lockedBeforeFirstWrite = (log: string[], marks: RegExp) => {
  const markAt = log.findIndex((sql) => marks.test(sql))
  const span = transactionsIn(log).find(({ from, to }) => from < markAt && markAt < to)
  assert.ok(span, `no transaction writes ${marks}:\n${log.join('\n')}`)
  const inside = log.slice(span.from + 1, span.to)
  const lockAt = inside.findIndex((sql) => LOCKS_SHIPMENT.test(sql) && !WRITES.test(sql))
  const writeAt = inside.findIndex((sql) => WRITES.test(sql))
  assert.ok(lockAt >= 0, 'the transaction reads no shipment row FOR UPDATE')
  assert.ok(lockAt < writeAt, 'the shipment row is locked after the first write')
  return inside
}

test('the retire statement reads the shipment row FOR UPDATE before it writes', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledParcel(c)

      const log = await statementsOf(() =>
        runWithActor(staff.id, () =>
          operations.cancelLabel({ shipment_id: shipment.id }, voids().cancel)
        )
      )

      const retire = log.find((sql) => /INSERT\s+INTO\s+shipping\.cancelled_labels/.test(sql))
      assert.ok(retire, 'no statement retired the label')
      const lockAt = retire.search(LOCKS_SHIPMENT)
      assert.ok(lockAt >= 0, 'the retire reads no shipment row FOR UPDATE')
      assert.ok(
        lockAt < retire.search(/INSERT\s+INTO\s+shipping\.cancelled_labels/),
        'the retire writes before it locks the shipment row'
      )
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('the refresh locks the shipment row FOR UPDATE in its transaction before it writes scans or the shipment', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { shipment } = await aLabelledParcel(c)

      const log = await statementsOf(() =>
        operations.getTracking(shipment.id, true, async () =>
          scanned([{ status: 'Picked Up', date: '2026-09-02T09:00:00Z' }])
        )
      )

      lockedBeforeFirstWrite(log, /INSERT\s+INTO\s+shipping\.tracking/)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('the number edit locks the shipment row FOR UPDATE before it retires the live number and writes the new one', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, order, shipment } = await aLabelledParcel(c)

      const log = await statementsOf(() =>
        runWithActor(staff.id, () =>
          orders.trackShipment(order.id, shipment.id, `${shipment.tracking_number}2`)
        )
      )

      const inside = lockedBeforeFirstWrite(log, /INSERT\s+INTO\s+shipping\.cancelled_labels/)
      const lockAt = inside.findIndex((sql) => LOCKS_SHIPMENT.test(sql) && !WRITES.test(sql))
      const numberAt = inside.findIndex(
        (sql) => /UPDATE\s+shipping\.shipments\s+SET\b/.test(sql) && /tracking_number/.test(sql)
      )
      assert.ok(numberAt >= 0, 'the edit wrote no number')
      assert.ok(lockAt < numberAt, 'the number is written before the row is locked')
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('the track of a cancelled label locks the shipment row FOR UPDATE in the transaction that writes its scans', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, shipment } = await aLabelledParcel(c)
      const label = await aCancelledLabel(c, shipment)

      const log = await statementsOf(() =>
        runWithActor(staff.id, () =>
          operations.trackCancelledLabel(shipment.id, label.id, true, async () =>
            scanned([{ status: 'Picked Up', date: '2026-08-02T09:00:00Z' }])
          )
        )
      )

      lockedBeforeFirstWrite(log, /INSERT\s+INTO\s+shipping\.tracking/)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})
