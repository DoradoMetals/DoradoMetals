import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser, anOrder } from '#shared/testing/builders/index.ts'
import {
  aGeneratedRow,
  aPdfBody,
  backdate,
  documentsOf,
  importing,
  stateOf,
} from '#shared/testing/document-imports.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inOrders = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.ORDERS, LOCKS.FULFILLMENTS, LOCKS.USERS],
  })

const WAITS_FOR_FINALIZATION = [
  { kind: 'invoice', generate: 'generate_invoice' },
  { kind: 'assay_results', generate: 'generate_assay_results' },
] as const

const aFinalizedOrder = async (c: PoolClient, customer: { id: string }) => {
  const order = await anOrder(c, customer, { direction: 'purchase' })
    .withLots(1)
    .withSpots()
    .withTotals({ total: 5200, shipping: 24.5, items: 5000 })
  await c.query('UPDATE orders.orders SET spots_locked = true WHERE id = $1', [order.id])
  return order
}

test('an import leaves the generated row of a kind that waits for finalization unavailable', async () => {
  await inOrders(async (c) => {
    const customer = await aUser(c)
    const order = await anOrder(c, customer, { direction: 'purchase' }).withLots(1)

    await asAdmin(TEST_ACTOR, async () => {
      const imported: Record<string, string> = {}
      for (const { kind } of WAITS_FOR_FINALIZATION) {
        const res = await importing(app, order.id, kind, aPdfBody(kind))
        assert.equal(res.status, 201, res.text)
        assert.equal(res.body.available, true)
        imported[kind] = res.body.pdf_id
      }

      const list = await documentsOf(app, order.id)
      for (const { kind } of WAITS_FOR_FINALIZATION) {
        const row = list.find((r) => r.kind === kind && r.imported !== true)
        assert.ok(row, `the generated ${kind} row is gone`)
        assert.equal(row.available, false, `${kind} was offered on an unfinalized order`)
        assert.equal(row.pdf_id, null)
        assert.equal(row.size_bytes, null)
        assert.equal(row.created_at, null)
        assert.equal(row.created_by_id, null)
        assert.equal(row.imported, false)
        const file = list.find((r) => r.kind === kind && r.imported === true)
        assert.equal(file?.pdf_id, imported[kind])
        assert.equal(file?.available, true)
      }
    })

    await as(customer, async () => {
      const list = await documentsOf(app, order.id)
      for (const { kind } of WAITS_FOR_FINALIZATION) {
        const row = list.find((r) => r.kind === kind && r.imported !== true)
        assert.equal(row?.available, false, `${kind} was offered to the customer`)
        assert.equal(row?.pdf_id, null)
        assert.equal(row?.size_bytes, null)
        assert.equal(row?.created_at, null)
      }
    })
  })
})

test('the download and generate routes answer an unfinalized order the same with or without an import', async () => {
  await inOrders(async (c) => {
    const customer = await aUser(c)
    const order = await anOrder(c, customer, { direction: 'purchase' }).withLots(1)

    const asks = async () =>
      await as(customer, async () => {
        const answers: { status: number; text: string }[] = []
        for (const { kind, generate } of WAITS_FOR_FINALIZATION) {
          const download = await request(app).get(`/api/orders/${order.id}/documents/${kind}`)
          const made = await request(app).post(`/api/pdf/${generate}`).send({ order_id: order.id })
          answers.push(
            { status: download.status, text: download.text },
            { status: made.status, text: made.text }
          )
        }
        return answers
      })

    const without = await asks()
    for (const answer of without) assert.equal(answer.status, 422, answer.text)

    await asAdmin(TEST_ACTOR, async () => {
      for (const { kind } of WAITS_FOR_FINALIZATION) {
        const res = await importing(app, order.id, kind, aPdfBody(kind))
        assert.equal(res.status, 201, res.text)
      }
    })

    assert.deepEqual(await asks(), without)

    await asAdmin(TEST_ACTOR, async () => {
      for (const { kind } of WAITS_FOR_FINALIZATION) {
        const res = await request(app).get(`/api/orders/${order.id}/documents/${kind}`)
        assert.equal(res.status, 422, res.text)
      }
    })
  })
}, 120_000)

test('a staff send of a kind that waits for finalization is refused after an import', async () => {
  await inOrders(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)

    await asAdmin(TEST_ACTOR, async () => {
      for (const { kind } of WAITS_FOR_FINALIZATION) {
        const res = await importing(app, order.id, kind, aPdfBody(kind))
        assert.equal(res.status, 201, res.text)
        const sent = await request(app).post(`/api/orders/${order.id}/documents/${kind}/send`)
        assert.equal(sent.status, 422, sent.text)
      }
    })
  })
}, 120_000)

test('on a finalized order an import is not the generated row’s file', async () => {
  await inOrders(async (c) => {
    const customer = await aUser(c)
    const order = await aFinalizedOrder(c, customer)

    await asAdmin(TEST_ACTOR, async () => {
      for (const { kind } of WAITS_FOR_FINALIZATION) {
        const res = await importing(app, order.id, kind, aPdfBody(kind))
        assert.equal(res.status, 201, res.text)
      }
      const list = await documentsOf(app, order.id)
      for (const { kind } of WAITS_FOR_FINALIZATION) {
        const row = list.find((r) => r.kind === kind && r.imported !== true)
        assert.ok(row, `the generated ${kind} row is gone`)
        assert.equal(row.available, true)
        assert.equal(row.pdf_id, null)
        assert.equal(row.size_bytes, null)
        assert.equal(row.created_at, null)
        assert.equal(row.created_by_id, null)
        assert.ok(list.some((r) => r.kind === kind && r.imported === true))
      }
    })
  })
})

test('a kind row reads the generated file whichever of it and an import is newer', async () => {
  await inOrders(async (c) => {
    const customer = await aUser(c)
    const order = await aFinalizedOrder(c, customer)

    await asAdmin(TEST_ACTOR, async () => {
      const generated = await aGeneratedRow(c, order.id, 'invoice')
      const file = await importing(app, order.id, 'invoice', aPdfBody('invoice'))
      assert.equal(file.status, 201, file.text)
      const pair = { generated, imported: file.body.pdf_id as string }

      for (const older of [pair.generated, pair.imported]) {
        await c.query(`UPDATE media.pdfs SET created_at = now() WHERE id = ANY($1::uuid[])`, [
          [pair.generated, pair.imported],
        ])
        await backdate(c, older, 10)

        const list = await documentsOf(app, order.id)
        const row = list.find((r) => r.kind === 'invoice' && r.imported !== true)
        assert.equal(row?.pdf_id, pair.generated)
        assert.equal(row?.size_bytes, 4096)
        assert.equal(row?.created_by_id, TEST_ACTOR.id)
        assert.equal(row?.available, true)
        const listed = list.filter((r) => r.kind === 'invoice' && r.imported === true)
        assert.deepEqual(
          listed.map((r) => r.pdf_id),
          [pair.imported]
        )
        assert.equal(listed[0]!.size_bytes, file.body.size_bytes)
      }

      assert.equal((await stateOf(c, pair.generated)).imported, false)
      assert.equal((await stateOf(c, pair.imported)).imported, true)
    })
  })
})

test('a generated file keeps the kind row available on an unfinalized order, an import beside it', async () => {
  await inOrders(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)

    await asAdmin(TEST_ACTOR, async () => {
      const generated = await aGeneratedRow(c, order.id, 'invoice', 10)
      const file = await importing(app, order.id, 'invoice', aPdfBody('invoice'))
      assert.equal(file.status, 201, file.text)

      const list = await documentsOf(app, order.id)
      const row = list.find((r) => r.kind === 'invoice' && r.imported !== true)
      assert.equal(row?.pdf_id, generated)
      assert.equal(row?.available, true)
      assert.equal(row?.size_bytes, 4096)
      const listed = list.filter((r) => r.kind === 'invoice' && r.imported === true)
      assert.deepEqual(
        listed.map((r) => r.pdf_id),
        [file.body.pdf_id]
      )
    })
  })
})
