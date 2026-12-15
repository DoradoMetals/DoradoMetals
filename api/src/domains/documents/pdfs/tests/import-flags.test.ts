import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aRefiningOrder, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { aPdfBody, stateOf } from '#shared/testing/document-imports.ts'
import { persistPdf, storeUpload } from '#documents/pdfs/store.ts'

afterAll(async () => {
  await pool.end()
})

const inOrders = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.ORDERS, LOCKS.FULFILLMENTS, LOCKS.USERS],
  })

test('a rendered document is stored as generated and an upload as an import', async () => {
  await inOrders(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)

    const rendered = await persistPdf('invoice', order.id, aPdfBody('rendered'), c)
    assert.ok(rendered, 'the rendered document was not stored')
    const uploaded = await storeUpload('invoice', order.id, null, aPdfBody('uploaded'))

    const generated = await stateOf(c, rendered)
    assert.equal(generated.imported, false)
    assert.equal(generated.order_id, order.id)
    assert.equal(generated.shared_at, null)
    assert.equal(generated.shared_by_id, null)

    const imported = await stateOf(c, uploaded)
    assert.equal(imported.imported, true)
    assert.equal(imported.order_id, order.id)
    assert.equal(imported.shared_at, null)
    assert.equal(imported.shared_by_id, null)
  })
})

test('an upload for a refiner order is stored as an import of that refiner order', async () => {
  await inOrders(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)
    const refining = await aRefiningOrder(c, order)

    const uploaded = await storeUpload('settlement', null, refining.id, aPdfBody('settlement'))

    const imported = await stateOf(c, uploaded)
    assert.equal(imported.imported, true)
    assert.equal(imported.order_id, null)
    assert.equal(imported.refining_order_id, refining.id)
    assert.equal(imported.shared_at, null)
  })
})
