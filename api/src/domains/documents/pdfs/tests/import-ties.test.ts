import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anImportRow, documentsOf, sharing } from '#shared/testing/document-imports.ts'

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

const wholeRow = async (c: PoolClient, id: string) => {
  const { rows } = await c.query(`SELECT * FROM media.pdfs WHERE id = $1`, [id])
  return rows[0]
}

async function aTiedPair(c: PoolClient) {
  const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)
  const first = await anImportRow(c, order.id, 'invoice')
  const second = await anImportRow(c, order.id, 'invoice')
  await c.query(`UPDATE media.pdfs SET created_at = $2::timestamptz WHERE id = ANY($1::uuid[])`, [
    [first, second],
    '2030-01-02T03:04:05.000Z',
  ])
  const { rows: stamps } = await c.query<{ n: number }>(
    `SELECT count(DISTINCT created_at)::int AS n FROM media.pdfs WHERE id = ANY($1::uuid[])`,
    [[first, second]]
  )
  assert.equal(stamps[0]!.n, 1, 'the two imports do not share one created_at')
  const { rows: smaller } = await c.query<{ id: string }>(
    `SELECT id FROM media.pdfs WHERE id = ANY($1::uuid[]) ORDER BY id LIMIT 1`,
    [[first, second]]
  )
  const listed = smaller[0]!.id
  const other = listed === first ? second : first
  return { order, listed, other }
}

test('the staff list shows one import of a kind two imports share a created_at in, the one with the smaller id', async () => {
  await inOrders(async (c) => {
    const { order, listed, other } = await aTiedPair(c)

    await asAdmin(TEST_ACTOR, async () => {
      const imports = (await documentsOf(app, order.id)).filter((row) => row.imported === true)
      assert.deepEqual(
        imports.map((row) => [row.kind, row.pdf_id]),
        [['invoice', listed]]
      )
      assert.ok(!imports.some((row) => row.pdf_id === other))
    })
  })
})

test('sharing the listed import of a tied kind stamps that row and leaves the other row null', async () => {
  await inOrders(async (c) => {
    const { order, listed, other } = await aTiedPair(c)
    const held = await wholeRow(c, other)

    await asAdmin(TEST_ACTOR, async () => {
      const res = await sharing(app, order.id, listed, { shared: true })
      assert.equal(res.status, 200, res.text)
      assert.equal(res.body.pdf_id, listed)
    })

    const stamped = await wholeRow(c, listed)
    assert.ok(stamped.shared_at instanceof Date)
    assert.equal(stamped.shared_by_id, TEST_ACTOR.id)
    const untouched = await wholeRow(c, other)
    assert.equal(untouched.shared_at, null)
    assert.equal(untouched.shared_by_id, null)
    assert.deepEqual(untouched, held)
  })
})

test('stopping the share of the listed import of a tied kind clears that row and leaves the other row as it was', async () => {
  await inOrders(async (c) => {
    const { order, listed, other } = await aTiedPair(c)
    const sharer = await aUser(c, { role: 'employee' })
    await c.query(
      `UPDATE media.pdfs SET shared_at = date_trunc('second', now()), shared_by_id = $2 WHERE id = $1`,
      [other, sharer.id]
    )
    const held = await wholeRow(c, other)
    assert.ok(held.shared_at instanceof Date)

    await asAdmin(TEST_ACTOR, async () => {
      const shared = await sharing(app, order.id, listed, { shared: true })
      assert.equal(shared.status, 200, shared.text)
      const stopped = await sharing(app, order.id, listed, { shared: false })
      assert.equal(stopped.status, 200, stopped.text)
      assert.equal(stopped.body.pdf_id, listed)
      assert.equal(stopped.body.shared_at, null)
    })

    const cleared = await wholeRow(c, listed)
    assert.equal(cleared.shared_at, null)
    assert.equal(cleared.shared_by_id, null)
    assert.deepEqual(await wholeRow(c, other), held)
  })
})

test('a share addressed to the other row of a tied kind answers 404 and writes nothing on either row', async () => {
  await inOrders(async (c) => {
    const { order, listed, other } = await aTiedPair(c)
    const sharer = await aUser(c, { role: 'employee' })

    await asAdmin(TEST_ACTOR, async () => {
      const internal = { listed: await wholeRow(c, listed), other: await wholeRow(c, other) }
      const share = await sharing(app, order.id, other, { shared: true })
      assert.equal(share.status, 404, share.text)
      assert.deepEqual(await wholeRow(c, listed), internal.listed)
      assert.deepEqual(await wholeRow(c, other), internal.other)

      await c.query(
        `UPDATE media.pdfs SET shared_at = date_trunc('second', now()), shared_by_id = $2 WHERE id = $1`,
        [other, sharer.id]
      )
      const shared = { listed: await wholeRow(c, listed), other: await wholeRow(c, other) }
      const unshare = await sharing(app, order.id, other, { shared: false })
      assert.equal(unshare.status, 404, unshare.text)
      assert.deepEqual(await wholeRow(c, listed), shared.listed)
      assert.deepEqual(await wholeRow(c, other), shared.other)
    })
  })
})
