import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import { RefiningOrderDocument } from '@dorado/contracts'
import pool from '#pool'
import { mockSessions, restoreSessions, as, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aRefiningOrder, aUser, anOrder } from '#shared/testing/builders/index.ts'
import {
  BOUNDARY,
  REFINER_KEYS,
  aPdfBody,
  backdate,
  documentsOf,
  importing,
  keysOf,
  mailing,
  multipart,
  reading,
  sharing,
  stateOf,
} from '#shared/testing/document-imports.ts'
import type { Listed } from '#shared/testing/document-imports.ts'

await mockSessions()
const { default: app } = await import('#app')
const delivery = await import('#documents/pdfs/delivery.ts')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inRefining = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.ORDERS, LOCKS.FULFILLMENTS, LOCKS.USERS],
  })

const refinerImport = (refining_order_id: string, kind: string, bytes: Buffer) =>
  request(app)
    .post(`/api/refining/orders/${refining_order_id}/documents/${kind}`)
    .set('content-type', `multipart/form-data; boundary=${BOUNDARY}`)
    .send(multipart(bytes))

const refinerList = async (refining_order_id: string): Promise<Listed[]> => {
  const res = await request(app).get(`/api/refining/orders/${refining_order_id}/documents`)
  assert.equal(res.status, 200, res.text)
  return res.body
}

test('a refiner import is stored as an import that nobody shares', async () => {
  await inRefining(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)
    const refining = await aRefiningOrder(c, order)

    await asAdmin(TEST_ACTOR, async () => {
      const res = await refinerImport(refining.id, 'settlement', aPdfBody('settlement'))
      assert.equal(res.status, 201, res.text)
      const stored = await stateOf(c, res.body.pdf_id)
      assert.equal(stored.imported, true)
      assert.equal(stored.order_id, null)
      assert.equal(stored.refining_order_id, refining.id)
      assert.equal(stored.shared_at, null)
      assert.equal(stored.shared_by_id, null)
    })
  })
})

test('the refiner list keeps its keys and its values, with the import in the kind row', async () => {
  await inRefining(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)
    const refining = await aRefiningOrder(c, order)
    const bytes = aPdfBody('settlement')

    await asAdmin(TEST_ACTOR, async () => {
      const before = await refinerList(refining.id)
      assert.deepEqual(
        before.map((row) => row.kind),
        ['invoice', 'lot_manifest', 'settlement']
      )
      assert.deepEqual(REFINER_KEYS, Object.keys(RefiningOrderDocument.shape).sort())
      for (const row of before) {
        assert.deepEqual(keysOf(row), REFINER_KEYS, `${row.kind} row`)
        assert.equal(RefiningOrderDocument.safeParse(row).success, true, `${row.kind} row`)
      }
      const empty = before.find((row) => row.kind === 'settlement')!
      assert.equal(empty.available, false)
      assert.equal(empty.pdf_id, null)

      const res = await refinerImport(refining.id, 'settlement', bytes)
      assert.equal(res.status, 201, res.text)
      assert.deepEqual(keysOf(res.body), REFINER_KEYS)

      const after = await refinerList(refining.id)
      for (const row of after) assert.deepEqual(keysOf(row), REFINER_KEYS, `${row.kind} row`)
      const row = after.find((r) => r.kind === 'settlement')!
      assert.equal(row.available, true)
      assert.equal(row.pdf_id, res.body.pdf_id)
      assert.equal(row.size_bytes, bytes.length)
      assert.equal(row.created_by_id, TEST_ACTOR.id)
      assert.deepEqual(row, res.body)
      assert.deepEqual(
        after.filter((r) => r.kind !== 'settlement'),
        before.filter((r) => r.kind !== 'settlement'),
        'the other kind rows changed'
      )
    })
  })
})

test('the refiner download answers the stored bytes of the newest import of a kind', async () => {
  await inRefining(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)
    const refining = await aRefiningOrder(c, order)
    const older = aPdfBody('older')
    const newer = aPdfBody('newer')

    await asAdmin(TEST_ACTOR, async () => {
      const first = await refinerImport(refining.id, 'settlement', older)
      assert.equal(first.status, 201, first.text)
      await c.query(
        `UPDATE media.pdfs SET created_at = created_at - interval '1 minute' WHERE id = $1`,
        [first.body.pdf_id]
      )
      const second = await refinerImport(refining.id, 'settlement', newer)
      assert.equal(second.status, 201, second.text)
      assert.equal(
        (await refinerList(refining.id)).find((r) => r.kind === 'settlement')?.pdf_id,
        second.body.pdf_id
      )
    })

    const bytes = await delivery.downloadRefiningDocument(refining.id, 'settlement', async () =>
      Buffer.from(newer)
    )
    assert.ok(Buffer.from(bytes).equals(newer))
  })
})

test('a refiner import has no share route, and a refiner order id names no order to share on', async () => {
  await inRefining(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)
    const refining = await aRefiningOrder(c, order)

    await asAdmin(TEST_ACTOR, async () => {
      const res = await refinerImport(refining.id, 'settlement', aPdfBody('settlement'))
      assert.equal(res.status, 201, res.text)
      const held = await stateOf(c, res.body.pdf_id)

      const onRefiner = await request(app)
        .patch(`/api/refining/orders/${refining.id}/imports/${res.body.pdf_id}`)
        .send({ shared: true })
      assert.equal(onRefiner.status, 404, onRefiner.text)
      const onOrder = await request(app)
        .patch(`/api/orders/${refining.id}/imports/${res.body.pdf_id}`)
        .send({ shared: true })
      assert.equal(onOrder.status, 404, onOrder.text)
      const through = await request(app)
        .patch(`/api/orders/${order.id}/imports/${res.body.pdf_id}`)
        .send({ shared: true })
      assert.equal(through.status, 404, through.text)

      assert.deepEqual(await stateOf(c, res.body.pdf_id), held)
      assert.equal(held.shared_at, null)
    })
  })
})

test('a refiner import of a kind orders list is in no order list, and its id names nothing on any order', async () => {
  await inRefining(async (c) => {
    const customer = await aUser(c)
    const first = await anOrder(c, customer, { direction: 'purchase' }).withLots(1)
    const second = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)
    const refining = await aRefiningOrder(c, first)

    await asAdmin(TEST_ACTOR, async () => {
      const own = await importing(app, first.id, 'invoice', aPdfBody('order invoice'))
      assert.equal(own.status, 201, own.text)
      await backdate(c, own.body.pdf_id)
      const res = await refinerImport(refining.id, 'invoice', aPdfBody('refiner invoice'))
      assert.equal(res.status, 201, res.text)
      const id = res.body.pdf_id as string
      const held = await stateOf(c, id)
      assert.equal(held.imported, true)

      for (const order of [first, second]) {
        const rows = await documentsOf(app, order.id)
        assert.ok(!rows.some((row) => row.pdf_id === id), 'an order list holds the refiner import')
        for (const body of [{ shared: true }, { shared: false }]) {
          const shared = await sharing(app, order.id, id, body)
          assert.equal(shared.status, 404, shared.text)
        }
        const read = await reading(app, order.id, id)
        assert.equal(read.status, 404, Buffer.from(read.body).toString())
        const sent = await mailing(app, order.id, id)
        assert.equal(sent.status, 404, sent.text)
      }

      const imports = (await documentsOf(app, first.id)).filter((row) => row.imported === true)
      assert.deepEqual(
        imports.map((row) => row.pdf_id),
        [own.body.pdf_id]
      )
      assert.deepEqual(await stateOf(c, id), held)
    })

    await as(customer, async () => {
      const rows = await documentsOf(app, first.id)
      assert.ok(!rows.some((row) => row.imported === true))
    })
  })
})
