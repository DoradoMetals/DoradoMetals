import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { runWithActor } from '#shared/http/actor.ts'
import { aUser, anAdmin, anAddress, anOrder, aShipment } from '#shared/testing/builders/index.ts'
import * as shipmentsRepo from '#db/shipping/shipments/repo.ts'
import * as shipmentView from '#logistics/shipping/shipments/view.ts'

await mockSessions()
const { default: app } = await import('#app')
const addressService = await import('#orders/addresses/service.ts')
const orders = await import('#orders/service.ts')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const REASON = 'Customer moved before the parcel left'

async function world(c: PoolClient, direction: 'purchase' | 'sale' = 'purchase') {
  const customer = await aUser(c, { name: 'Relabel Customer' })
  const admin = await anAdmin(c)
  const old = await anAddress(c, customer)
  const next = await anAddress(c, customer, {
    state: direction === 'sale' ? 'TX' : 'OK',
    zip: '73301',
    default_shipping: false,
  })
  const other = await anAddress(c, customer, { state: 'CA', zip: '90001', default_shipping: false })
  const order = await anOrder(c, customer, { direction }).withLots(1).withAddress(old)
  const shipment = await aShipment(c, order)
  return { customer, admin, next, other, order, shipment }
}

const trackingOf = async (c: PoolClient, id: string) =>
  (await c.query(`SELECT tracking_number FROM shipping.shipments WHERE id = $1`, [id])).rows[0]
    .tracking_number

const rowOf = async (c: PoolClient, id: string) => {
  const { rows } = await c.query(`SELECT * FROM shipping.shipments WHERE id = $1`, [id])
  const { updated_at: _updated, ...row } = rows[0] ?? {}
  return row
}

const cancelledOf = async (c: PoolClient, shipment_id: string) =>
  (
    await c.query(
      `SELECT tracking_number, reason FROM shipping.cancelled_labels
        WHERE shipment_id = $1 ORDER BY cancelled_at, id`,
      [shipment_id]
    )
  ).rows

const reasonsOf = async (c: PoolClient, order_id: string) =>
  (await c.query(`SELECT reason FROM orders.action_reasons WHERE order_id = $1`, [order_id])).rows

const run = (fn: (c: PoolClient) => Promise<void>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: LOCKS.ORDERS })

test('a change snapshots the new address, stores the reason, voids then buys once', async () => {
  await run(async (c) => {
    const w = await world(c)
    const calls: string[] = []
    const view = await addressService.change(
      w.order.id,
      { address_id: w.next.id, reason: REASON },
      async (tn) => {
        calls.push(`void ${tn}`)
        return true
      },
      async (id) => {
        calls.push(`buy ${id}`)
      },
      async (id) => {
        calls.push(`buy ${id}`)
      }
    )
    assert.deepEqual(calls, [`void ${w.shipment.tracking_number}`, `buy ${w.shipment.id}`])
    assert.equal(view.address?.state, 'OK')
    const link = await c.query(
      `SELECT source_address_id FROM orders.addresses WHERE order_id = $1`,
      [w.order.id]
    )
    assert.equal(link.rows[0].source_address_id, w.next.id)
    assert.equal((await reasonsOf(c, w.order.id))[0].reason, REASON)
    assert.equal(await trackingOf(c, w.shipment.id), null, 'the voided number stayed live')
    assert.deepEqual(
      await cancelledOf(c, w.shipment.id),
      [{ tracking_number: w.shipment.tracking_number, reason: 'relabelled' }],
      'the voided label was not kept as a cancelled label'
    )
    assert.equal((await rowOf(c, w.shipment.id)).shipping_status, 'Cancelled')
  })
})

test('a failed void leaves the label on the shipment, writes no cancelled label and buys nothing', async () => {
  await run(async (c) => {
    const w = await world(c)
    const { shipper_address_id: _retargeted, ...before } = await rowOf(c, w.shipment.id)
    let bought = 0
    const buy = async () => {
      bought += 1
    }
    await addressService.change(
      w.order.id,
      { address_id: w.next.id, reason: REASON },
      async () => false,
      buy,
      buy
    )
    assert.equal(bought, 0)
    assert.equal(await trackingOf(c, w.shipment.id), w.shipment.tracking_number)
    assert.deepEqual(await cancelledOf(c, w.shipment.id), [])
    const { shipper_address_id: _moved, ...after } = await rowOf(c, w.shipment.id)
    assert.deepEqual(after, before, 'a failed void changed the shipment beyond its address')
  })
})

test('a change retires the voided label as relabelled before it buys, and the shipment holds the new number', async () => {
  await run(async (c) => {
    const w = await world(c)
    const next = `${w.shipment.tracking_number}2`
    const atBuy: unknown[] = []
    const buy = async (id: string) => {
      const row = await rowOf(c, id)
      atBuy.push([id, row.tracking_number, row.shipping_status])
      await shipmentsRepo.update(
        id,
        { tracking_number: next, label_type: 'Generated', shipping_status: 'Label Created' },
        c
      )
    }

    await runWithActor(w.admin.id, () =>
      addressService.change(
        w.order.id,
        { address_id: w.next.id, reason: REASON },
        async () => true,
        buy,
        buy
      )
    )

    assert.deepEqual(
      atBuy,
      [[w.shipment.id, null, 'Cancelled']],
      'the new label was bought before the voided one was retired'
    )
    assert.deepEqual(await cancelledOf(c, w.shipment.id), [
      { tracking_number: w.shipment.tracking_number, reason: 'relabelled' },
    ])
    const { rows } = await c.query(
      `SELECT cancelled_by_id FROM shipping.cancelled_labels WHERE shipment_id = $1`,
      [w.shipment.id]
    )
    assert.equal(rows[0]?.cancelled_by_id, w.admin.id)
    assert.equal(await trackingOf(c, w.shipment.id), next)
  })
})

test('two changes keep two cancelled labels, oldest first, and the shipment holds the third number', async () => {
  await run(async (c) => {
    const w = await world(c)
    const first = w.shipment.tracking_number
    const numbers = [`${first}2`, `${first}3`]
    const buy = async (id: string) => {
      await shipmentsRepo.update(
        id,
        { tracking_number: numbers.shift()!, shipping_status: 'Label Created' },
        c
      )
    }
    const voided: string[] = []
    const cancel = async (tn: string) => {
      voided.push(tn)
      return true
    }

    await addressService.change(
      w.order.id,
      { address_id: w.next.id, reason: REASON },
      cancel,
      buy,
      buy
    )
    // One transaction holds one now(): the first change is an hour earlier.
    await c.query(
      `UPDATE shipping.cancelled_labels SET cancelled_at = cancelled_at - interval '1 hour'
        WHERE shipment_id = $1`,
      [w.shipment.id]
    )
    const third = await anAddress(c, w.customer, {
      state: 'NM',
      zip: '87101',
      default_shipping: false,
    })
    await addressService.change(
      w.order.id,
      { address_id: third.id, reason: REASON },
      cancel,
      buy,
      buy
    )

    assert.deepEqual(voided, [first, `${first}2`])
    const view = await shipmentView.getById(w.shipment.id, true)
    assert.deepEqual(
      view?.cancelled_labels.map((l) => [l.tracking_number, l.reason]),
      [
        [first, 'relabelled'],
        [`${first}2`, 'relabelled'],
      ],
      'the cancelled labels are not both kept, oldest first'
    )
    assert.equal(await trackingOf(c, w.shipment.id), `${first}3`)
  })
})

test('a number edit that commits while the relabel waits for the void: the address change stands, no label is bought and the edited number is not relabelled', async () => {
  await run(async (c) => {
    const w = await world(c, 'sale')
    const edited = `${w.shipment.tracking_number}7`
    let bought = 0
    const buy = async () => {
      bought += 1
    }

    const view = await addressService.change(
      w.order.id,
      { address_id: w.next.id, reason: REASON },
      async () => {
        await orders.trackShipment(w.order.id, w.shipment.id, edited)
        return true
      },
      buy,
      buy
    )

    assert.equal(view.address?.state, 'TX')
    assert.equal(view.address?.source_address_id, w.next.id)
    assert.equal(bought, 0, 'a label was bought for a number the carrier did not void')
    assert.deepEqual(await cancelledOf(c, w.shipment.id), [
      { tracking_number: w.shipment.tracking_number, reason: 'edited' },
    ])
    assert.equal(await trackingOf(c, w.shipment.id), edited)
  })
})

test('a sale that would move state is refused and writes nothing', async () => {
  await run(async (c) => {
    const w = await world(c, 'sale')
    await assert.rejects(
      () => addressService.change(w.order.id, { address_id: w.other.id, reason: REASON }),
      /sales tax/
    )
    assert.deepEqual(await reasonsOf(c, w.order.id), [])
    assert.equal(await trackingOf(c, w.shipment.id), w.shipment.tracking_number)
  })
})

test('a shipped parcel is refused', async () => {
  await run(async (c) => {
    const w = await world(c)
    await c.query(`UPDATE shipping.shipments SET shipped_at = now() WHERE id = $1`, [w.shipment.id])
    await assert.rejects(
      () => addressService.change(w.order.id, { address_id: w.next.id, reason: REASON }),
      /in motion/
    )
    assert.deepEqual(await reasonsOf(c, w.order.id), [])
  })
})

test('a customer gets 403 and an admin gets past the guard', async () => {
  await run(async (c) => {
    const w = await world(c)
    await as({ ...w.customer, role: 'user' }, async () => {
      const res = await request(app)
        .post(`/api/orders/${w.order.id}/address`)
        .send({ address_id: w.next.id, reason: REASON })
      assert.equal(res.status, 403)
    })
    await asAdmin(w.admin, async () => {
      const res = await request(app)
        .post(`/api/orders/${w.order.id}/address`)
        .send({ address_id: w.next.id, reason: 'short' })
      assert.equal(res.status, 400)
    })
  })
})

test('a second change shows the newest address, with the book id it came from', async () => {
  await run(async (c) => {
    const w = await world(c)
    const noop = async () => true
    const buy = async () => {}
    await addressService.change(
      w.order.id,
      { address_id: w.next.id, reason: REASON },
      noop,
      buy,
      buy
    )
    const third = await anAddress(c, w.customer, {
      state: 'NM',
      zip: '87101',
      default_shipping: false,
    })
    const view = await addressService.change(
      w.order.id,
      { address_id: third.id, reason: REASON },
      noop,
      buy,
      buy
    )
    assert.equal(view.address?.state, 'NM')
    assert.equal(view.address?.source_address_id, third.id)
    assert.notEqual(view.address?.id, third.id)
    const rows = await c.query(`SELECT 1 FROM orders.addresses WHERE order_id = $1`, [w.order.id])
    assert.equal(rows.rowCount, 1)
  })
})

test('a change keeps the previous address row and records its id', async () => {
  await run(async (c) => {
    const w = await world(c)
    const before = await c.query(`SELECT address_id FROM orders.addresses WHERE order_id = $1`, [
      w.order.id,
    ])
    const oldId = before.rows[0].address_id
    const noop = async () => true
    const buy = async () => {}
    await addressService.change(
      w.order.id,
      { address_id: w.next.id, reason: REASON },
      noop,
      buy,
      buy
    )
    const after = await c.query(
      `SELECT address_id, previous_address_id FROM orders.addresses WHERE order_id = $1`,
      [w.order.id]
    )
    assert.equal(after.rows[0].previous_address_id, oldId)
    assert.notEqual(after.rows[0].address_id, oldId)
    const kept = await c.query(`SELECT 1 FROM places.addresses WHERE id = $1`, [oldId])
    assert.equal(kept.rowCount, 1)
  })
})
