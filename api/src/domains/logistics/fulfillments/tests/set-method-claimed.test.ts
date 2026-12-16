import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { recordStatements, transactionsIn } from '#shared/testing/statement-log.ts'
import {
  aUser,
  anAdmin,
  anOrder,
  anUnlabelledShipment,
  fulfillmentMethodId,
} from '#shared/testing/builders/index.ts'
import { shipmentRowOf } from '#shared/testing/parcel-to-label.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const OPTS = {
  actor: TEST_ACTOR.id,
  lock: [LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS, LOCKS.FULFILLMENTS],
}

async function aParcelWithStatus(c: PoolClient, status: string | null) {
  const staff = await anAdmin(c)
  const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
  const shipment = await anUnlabelledShipment(c, order, { method: 'CARRIER DROPOFF' })
  await c.query(`UPDATE shipping.shipments SET shipping_status = $2 WHERE id = $1`, [
    shipment.id,
    status,
  ])
  return { staff, shipment, fulfillment_id: shipment.fulfillment_id }
}

async function whatItIs(c: PoolClient, fulfillment_id: string, shipment_id: string) {
  const held = async (table: string) =>
    (
      await c.query(`SELECT * FROM fulfillments.${table} WHERE fulfillment_id = $1`, [
        fulfillment_id,
      ])
    ).rows
  return {
    fulfillment: (
      await c.query(`SELECT * FROM fulfillments.fulfillments WHERE id = $1`, [fulfillment_id])
    ).rows,
    shipment: await shipmentRowOf(c, shipment_id),
    pickups: await held('pickups'),
    directs: await held('directs'),
    dropoffs: await held('dropoffs'),
  }
}

const TARGETS: [string, string][] = [
  ['PICKUP', 'PICKUP'],
  ['APPOINTMENT', 'a direct hand-over'],
]

for (const [type, what] of TARGETS) {
  test(`set_method to ${what} while the shipment is Label Pending answers 409 and writes nothing`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const { staff, shipment, fulfillment_id } = await aParcelWithStatus(c, 'Label Pending')
        const method_id = await fulfillmentMethodId(c, type, 'purchase')
        const before = await whatItIs(c, fulfillment_id, shipment.id)

        const res = await asAdmin(staff, () =>
          request(app).post('/api/fulfillments/set_method').send({ fulfillment_id, method_id })
        )

        assert.equal(res.status, 409, res.text)
        assert.deepEqual(await whatItIs(c, fulfillment_id, shipment.id), before)
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })

  test(`set_method to ${what} while the shipment has an empty status moves the fulfillment`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const { staff, shipment, fulfillment_id } = await aParcelWithStatus(c, null)
        const method_id = await fulfillmentMethodId(c, type, 'purchase')

        const res = await asAdmin(staff, () =>
          request(app).post('/api/fulfillments/set_method').send({ fulfillment_id, method_id })
        )

        assert.equal(res.status, 200, res.text)
        const { rows } = await c.query(
          `SELECT method_id FROM fulfillments.fulfillments WHERE id = $1`,
          [fulfillment_id]
        )
        assert.equal(rows[0].method_id, method_id, 'the method did not change')
        assert.equal((await shipmentRowOf(c, shipment.id)).shipping_status, null)
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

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

const transactionLocking = (log: string[]) => {
  const lockAt = log.findIndex((sql) => LOCKS_SHIPMENT.test(sql) && !WRITES.test(sql))
  assert.ok(lockAt >= 0, `no statement read a shipment row FOR UPDATE:\n${log.join('\n')}`)
  const span = transactionsIn(log).find(({ from, to }) => from < lockAt && lockAt < to)
  assert.ok(span, 'the shipment row was read FOR UPDATE outside a transaction')
  return { span, inside: log.slice(span.from + 1, span.to) }
}

test('set_method away from SHIPMENT reads the shipment row FOR UPDATE inside its transaction before its first write', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, fulfillment_id } = await aParcelWithStatus(c, null)
      const method_id = await fulfillmentMethodId(c, 'PICKUP', 'purchase')

      const log = await statementsOf(async () => {
        const res = await asAdmin(staff, () =>
          request(app).post('/api/fulfillments/set_method').send({ fulfillment_id, method_id })
        )
        assert.equal(res.status, 200, res.text)
      })

      const { span, inside } = transactionLocking(log)
      assert.equal(span.ended, 'COMMIT')
      const lockAt = inside.findIndex((sql) => LOCKS_SHIPMENT.test(sql) && !WRITES.test(sql))
      const writeAt = inside.findIndex((sql) => WRITES.test(sql))
      assert.ok(writeAt >= 0, 'the transaction wrote nothing')
      assert.ok(lockAt < writeAt, 'the shipment row is read FOR UPDATE after the first write')
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a set_method refused for a claimed shipment read the shipment row FOR UPDATE in the transaction that refused it', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { staff, fulfillment_id } = await aParcelWithStatus(c, 'Label Pending')
      const method_id = await fulfillmentMethodId(c, 'PICKUP', 'purchase')

      const log = await statementsOf(async () => {
        const res = await asAdmin(staff, () =>
          request(app).post('/api/fulfillments/set_method').send({ fulfillment_id, method_id })
        )
        assert.equal(res.status, 409, res.text)
      })

      const { span, inside } = transactionLocking(log)
      assert.equal(span.ended, 'ROLLBACK')
      assert.equal(inside.filter((sql) => WRITES.test(sql)).length, 0, 'the refused call wrote')
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})
