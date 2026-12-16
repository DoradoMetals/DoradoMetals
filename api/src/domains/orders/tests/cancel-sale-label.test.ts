import { test, afterAll, beforeEach, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { runWithActor } from '#shared/http/actor.ts'
import { aUser, anAdmin, anOrder, aShipment } from '#shared/testing/builders/index.ts'
import * as orders from '#orders/service.ts'

const doors = vi.hoisted((): Record<string, (...args: any[]) => Promise<unknown>> => ({}))

vi.mock('#logistics/shipping/operations/handler.ts', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  return Object.fromEntries(
    Object.keys(real).map((name) => [
      name,
      async (...args: unknown[]) => {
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
  for (const name of Object.keys(doors)) delete doors[name]
})

const OPTS = {
  actor: TEST_ACTOR.id,
  lock: [LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS, LOCKS.FULFILLMENTS],
}
const REASON = 'customer changed their mind'
const FILE = 'SALE-LABEL-FILE'

async function aLabelledSale(c: PoolClient) {
  const buyer = await aUser(c)
  const staff = await anAdmin(c)
  const order = await anOrder(c, buyer, { direction: 'sale' }).withLots(1)
  const shipment = await aShipment(c, order)
  await c.query(
    `UPDATE shipping.shipments SET label = convert_to($2, 'UTF8'), label_type = 'Generated'
      WHERE id = $1`,
    [shipment.id, FILE]
  )
  return { staff, order, shipment }
}

const paidNothing: typeof orders.SALE_CANCEL_WORLD = {
  ...orders.SALE_CANCEL_WORLD,
  reconcileIntentFor: async () => null,
  cancelIntent: async () => undefined,
}

const voidAt = (door: (tracking_number: string) => Promise<void>) => {
  doors.cancelLabel = async (
    _carrier: string,
    _client: unknown,
    input: { trackingNumber: string }
  ) => await door(input.trackingNumber)
}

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
         FROM shipping.cancelled_labels WHERE shipment_id = $1 ORDER BY cancelled_at, id`,
      [shipment_id]
    )
  ).rows

const cancelledAtOf = async (c: PoolClient, order_id: string) =>
  (await c.query(`SELECT cancelled_at FROM orders.orders WHERE id = $1`, [order_id])).rows[0]
    .cancelled_at

test('a sale cancel voids its Outbound label through its own carrier door and retires it as cancelled', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, order, shipment } = await aLabelledSale(c)
      const asked: string[] = []
      voidAt(async (tracking_number) => {
        asked.push(tracking_number)
      })

      const view = await runWithActor(staff.id, () =>
        orders.cancelSale(order.id, { reason: REASON }, paidNothing)
      )

      assert.ok(view.order.cancelled_at, 'the sale was not cancelled')
      assert.deepEqual(asked, [shipment.tracking_number], 'the live number was not voided once')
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
        [null, null, null, 'Cancelled']
      )
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a sale cancel whose void the carrier refuses stays cancelled, writes no cancelled label and leaves the shipment row as it was', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, order, shipment } = await aLabelledSale(c)
      const before = await rowOf(c, shipment.id)
      voidAt(async () => {
        throw new Error('the carrier refused the void')
      })

      await runWithActor(staff.id, () =>
        orders.cancelSale(order.id, { reason: REASON }, paidNothing)
      )

      assert.ok(await cancelledAtOf(c, order.id), 'a refused void undid the sale cancel')
      assert.deepEqual(await cancelledOf(c, shipment.id), [])
      assert.deepEqual(await rowOf(c, shipment.id), before, 'a refused void changed the shipment')
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a number edit that commits while the sale cancel waits for the void: the sale stays cancelled and no label is retired as cancelled', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, order, shipment } = await aLabelledSale(c)
      const edited = `${shipment.tracking_number}7`
      voidAt(async () => {
        await orders.trackShipment(order.id, shipment.id, edited)
      })

      await runWithActor(staff.id, () =>
        orders.cancelSale(order.id, { reason: REASON }, paidNothing)
      )

      assert.ok(await cancelledAtOf(c, order.id), 'the sale was not cancelled')
      assert.deepEqual(
        (await cancelledOf(c, shipment.id)).map((l) => [l.tracking_number, l.reason]),
        [[shipment.tracking_number, 'edited']],
        'the sale cancel retired a number the carrier did not void'
      )
      assert.equal((await rowOf(c, shipment.id)).tracking_number, edited)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})
