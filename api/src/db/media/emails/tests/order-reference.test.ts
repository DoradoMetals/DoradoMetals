import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { inRollback } from '#shared/testing/rollback.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import {
  aProduct,
  aShipment,
  aUser,
  anOrder,
  fulfillmentMethodId,
} from '#shared/testing/builders/index.ts'
import * as ordersRepo from '#db/orders/repo.ts'
import * as fulfillments from '#db/fulfillments/repo.ts'
import * as pickupsRepo from '#db/fulfillments/pickups/repo.ts'
import * as directsRepo from '#db/fulfillments/directs/repo.ts'
import * as shipmentsRepo from '#db/shipping/shipments/repo.ts'
import * as repo from '#db/media/emails/repo.ts'
import type { BuiltOrder } from '#shared/testing/builders/orders.ts'

afterAll(async () => {
  await pool.end()
})

const LOCK = [LOCKS.ORDERS, LOCKS.FULFILLMENTS, LOCKS.USERS]

type Read = {
  name: string
  read: (order_id: string, c: PoolClient) => Promise<object | null>
  prepare?: (c: PoolClient, order: BuiltOrder) => Promise<void>
  purchaseOnly?: boolean
}

async function delivered(c: PoolClient, order: BuiltOrder): Promise<void> {
  const shipment = await aShipment(c, order)
  await shipmentsRepo.update(
    shipment.id,
    { delivered_at: new Date().toISOString(), shipping_status: 'Delivered' },
    c
  )
}

async function aBooking(c: PoolClient, order: BuiltOrder, type: string): Promise<void> {
  const method_id = await fulfillmentMethodId(c, type, 'purchase')
  const made = await fulfillments.create(order.id, method_id, 'PENDING', c)
  assert.ok(made?.id, 'no fulfillment was created')
  const start_time = new Date(Date.now() + 86_400_000).toISOString()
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

const READS: Read[] = [
  { name: 'order received', read: (id, c) => repo.orderReceived(id, c) },
  { name: 'document sent', read: (id, c) => repo.documentSent(id, 'Invoice', 2048, c) },
  { name: 'shipment sent', read: (id, c) => repo.shipmentSent(id, c), prepare: inTransit },
  { name: 'shipment received', read: (id, c) => repo.shipmentReceived(id, c), prepare: delivered },
  {
    name: 'pickup booked',
    read: (id, c) => repo.pickupBooked(id, c),
    prepare: (c, o) => aBooking(c, o, 'PICKUP'),
  },
  {
    name: 'pickup complete',
    read: (id, c) => repo.pickupComplete(id, c),
    prepare: (c, o) => aBooking(c, o, 'PICKUP'),
  },
  {
    name: 'appointment booked',
    read: (id, c) => repo.appointmentBooked(id, c),
    prepare: (c, o) => aBooking(c, o, 'APPOINTMENT'),
  },
  {
    name: 'appointment reminder',
    read: (id, c) => repo.appointmentTomorrow(id, c),
    prepare: (c, o) => aBooking(c, o, 'APPOINTMENT'),
  },
  { name: 'payout sent', read: (id, c) => repo.payoutSent(id, c), purchaseOnly: true },
]

function assertCarriesReference(row: object, expected: string, what: string): void {
  const fields = Object.entries(row).filter(([key]) => key.endsWith('reference'))
  assert.equal(fields.length, 1, `${what} holds ${fields.length} reference fields, not one`)
  assert.equal(fields[0]![1], expected, `${what} holds another reference`)
}

async function anOrderOf(c: PoolClient, direction: 'purchase' | 'sale'): Promise<BuiltOrder> {
  const user = await aUser(c)
  if (direction === 'purchase') {
    return anOrder(c, user, { direction }).withLots(1).withTotals({ total: 1000 })
  }
  return anOrder(c, user, { direction })
    .withLines({
      metal_id: 'Gold',
      bullion_id: (await aProduct(c, { metal_id: 'Gold', content: 1 })).id,
      content: 1,
      premium: 1.05,
      quantity: 1,
    })
    .withSpots()
    .withTotals({ items: 210, total: 210 })
}

for (const direction of ['purchase', 'sale'] as const) {
  test(`every mail row of a ${direction} order carries the reference of the order view`, async () => {
    await inRollback(
      async (c: PoolClient) => {
        for (const { name, read, prepare, purchaseOnly } of READS) {
          if (purchaseOnly && direction === 'sale') continue
          const order = await anOrderOf(c, direction)
          await prepare?.(c, order)
          const view = await ordersRepo.view(order.id, c)
          assert.ok(view, `${name}: the order view is missing`)
          assert.equal(view.reference, `${direction === 'sale' ? 'SO' : 'PO'}-${order.number}`)

          const row = await read(order.id, c)
          assert.ok(row, `${name} has no row for the order`)
          assertCarriesReference(row, view.reference, name)
        }
      },
      { lock: LOCK }
    )
  })
}
