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
import { carrierServiceId } from '#shared/testing/builders/index.ts'
import { aParcelToLabel, shipmentRowOf } from '#shared/testing/parcel-to-label.ts'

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
  const parcel = await aParcelToLabel(c)
  await c.query(`UPDATE shipping.shipments SET shipping_status = $2 WHERE id = $1`, [
    parcel.shipment_id,
    status,
  ])
  const other = await carrierServiceId(c, 'Priority Overnight')
  assert.notEqual(other, parcel.carrier_service_id, 'fixture: the two services are one')
  return { ...parcel, other }
}

const patch = (id: string, carrier_service_id: string) =>
  request(app).patch(`/api/shipments/${id}`).send({ carrier_service_id })

test('a carrier_service_id change while the shipment is Label Pending answers 409 and writes nothing', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelWithStatus(c, 'Label Pending')
      const before = await shipmentRowOf(c, parcel.shipment_id)

      const res = await asAdmin(parcel.staff, () => patch(parcel.shipment_id, parcel.other))

      assert.equal(res.status, 409, res.text)
      assert.deepEqual(await shipmentRowOf(c, parcel.shipment_id), before)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a carrier_service_id change while the shipment has an empty status is written', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelWithStatus(c, null)

      const res = await asAdmin(parcel.staff, () => patch(parcel.shipment_id, parcel.other))

      assert.equal(res.status, 200, res.text)
      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.equal(row.carrier_service_id, parcel.other, 'the service did not change')
      assert.equal(row.shipping_status, null)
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

const transactionLocking = (log: string[]) => {
  const lockAt = log.findIndex((sql) => LOCKS_SHIPMENT.test(sql) && !WRITES.test(sql))
  assert.ok(lockAt >= 0, `no statement read a shipment row FOR UPDATE:\n${log.join('\n')}`)
  const span = transactionsIn(log).find(({ from, to }) => from < lockAt && lockAt < to)
  assert.ok(span, 'the shipment row was read FOR UPDATE outside a transaction')
  return { span, inside: log.slice(span.from + 1, span.to) }
}

test('a carrier_service_id change reads the shipment row FOR UPDATE inside its transaction before its first write', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelWithStatus(c, null)

      const log = await statementsOf(async () => {
        const res = await asAdmin(parcel.staff, () => patch(parcel.shipment_id, parcel.other))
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

test('a carrier_service_id change refused for a claimed shipment read the shipment row FOR UPDATE in the transaction that refused it', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelWithStatus(c, 'Label Pending')

      const log = await statementsOf(async () => {
        const res = await asAdmin(parcel.staff, () => patch(parcel.shipment_id, parcel.other))
        assert.equal(res.status, 409, res.text)
      })

      const { span, inside } = transactionLocking(log)
      assert.equal(span.ended, 'ROLLBACK')
      assert.equal(inside.filter((sql) => WRITES.test(sql)).length, 0, 'the refused call wrote')
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})
