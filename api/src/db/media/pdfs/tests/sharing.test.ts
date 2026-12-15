import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { LOCKS } from '#shared/testing/locks.ts'
import { rollbackIn } from '#shared/testing/rollback.ts'
import {
  aRefiningOrder,
  aTag,
  aUser,
  anOrder,
  anUnknownId,
} from '#shared/testing/builders/index.ts'

afterAll(async () => {
  await pool.end()
})

const inRollback = rollbackIn({ lock: [LOCKS.ORDERS, LOCKS.USERS] })

const CHECK_VIOLATION = '23514'
const FOREIGN_KEY_VIOLATION = '23503'
const NOT_NULL_VIOLATION = '23502'

type Fields = {
  order_id?: string | null
  refining_order_id?: string | null
  imported?: boolean
  shared_at?: string | null
  shared_by_id?: string | null
}

async function aRow(c: PoolClient, fields: Fields): Promise<string> {
  const tag = aTag()
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO media.pdfs
       (kind, order_id, refining_order_id, path, size_bytes, checksum, imported, shared_at, shared_by_id)
     VALUES ('invoice', $1, $2, $3, 10, $4, $5, $6, $7)
     RETURNING id`,
    [
      fields.order_id ?? null,
      fields.refining_order_id ?? null,
      `pdfs/${tag}.pdf`,
      tag,
      fields.imported ?? false,
      fields.shared_at ?? null,
      fields.shared_by_id ?? null,
    ]
  )
  return rows[0]!.id
}

async function codeOf(c: PoolClient, sql: string, params: unknown[]): Promise<string | null> {
  await c.query('SAVEPOINT attempt')
  try {
    await c.query(sql, params)
    await c.query('RELEASE SAVEPOINT attempt')
    return null
  } catch (err) {
    await c.query('ROLLBACK TO SAVEPOINT attempt')
    return (err as { code?: string }).code ?? 'no code'
  }
}

const SHARE = `UPDATE media.pdfs SET shared_at = now() WHERE id = $1`

async function anOrderId(c: PoolClient) {
  return (await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)).id
}

test('a row written with no flag is a generated document with no share', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const tag = aTag()
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO media.pdfs (kind, order_id, path, size_bytes, checksum)
       VALUES ('invoice', $1, $2, 10, $3) RETURNING id`,
      [order_id, `pdfs/${tag}.pdf`, tag]
    )
    const { rows: read } = await c.query(
      `SELECT imported, shared_at, shared_by_id FROM media.pdfs WHERE id = $1`,
      [rows[0]!.id]
    )
    assert.deepEqual(read[0], { imported: false, shared_at: null, shared_by_id: null })
  })
})

test('an order import takes a share stamp and a share can be cleared again', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const staff = await aUser(c, { role: 'employee' })
    const id = await aRow(c, { order_id, imported: true })

    const shared = await codeOf(
      c,
      `UPDATE media.pdfs SET shared_at = now(), shared_by_id = $2 WHERE id = $1`,
      [id, staff.id]
    )
    assert.equal(shared, null)
    const { rows } = await c.query(
      `SELECT shared_at IS NOT NULL AS shared, shared_by_id FROM media.pdfs WHERE id = $1`,
      [id]
    )
    assert.deepEqual(rows[0], { shared: true, shared_by_id: staff.id })

    const cleared = await codeOf(
      c,
      `UPDATE media.pdfs SET shared_at = NULL, shared_by_id = NULL WHERE id = $1`,
      [id]
    )
    assert.equal(cleared, null)
  })
})

test('a share is refused on a generated row, a refiner import and a file of no order', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)
    const refining = await aRefiningOrder(c, order)

    const generated = await aRow(c, { order_id, imported: false })
    const refiner = await aRow(c, { refining_order_id: refining.id, imported: true })
    const unattached = await aRow(c, { imported: true })

    for (const [what, id] of Object.entries({ generated, refiner, unattached })) {
      assert.equal(await codeOf(c, SHARE, [id]), CHECK_VIOLATION, `${what} row took a share`)
    }
    const { rows } = await c.query(
      `SELECT count(*)::int AS n FROM media.pdfs
        WHERE id = ANY($1::uuid[]) AND shared_at IS NOT NULL`,
      [[generated, refiner, unattached]]
    )
    assert.equal(rows[0].n, 0)
  })
})

test('a row cannot be written shared when it is not an order import', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const tag = aTag()
    const code = await codeOf(
      c,
      `INSERT INTO media.pdfs (kind, order_id, path, size_bytes, checksum, imported, shared_at)
       VALUES ('invoice', $1, $2, 10, $3, false, now())`,
      [order_id, `pdfs/${tag}.pdf`, tag]
    )
    assert.equal(code, CHECK_VIOLATION)
  })
})

test('a sharer without a share time is refused, and so is clearing the time and keeping the sharer', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const staff = await aUser(c, { role: 'employee' })
    const internal = await aRow(c, { order_id, imported: true })
    assert.equal(
      await codeOf(c, `UPDATE media.pdfs SET shared_by_id = $2 WHERE id = $1`, [
        internal,
        staff.id,
      ]),
      CHECK_VIOLATION
    )

    const shared = await aRow(c, { order_id, imported: true })
    await c.query(`UPDATE media.pdfs SET shared_at = now(), shared_by_id = $2 WHERE id = $1`, [
      shared,
      staff.id,
    ])
    assert.equal(
      await codeOf(c, `UPDATE media.pdfs SET shared_at = NULL WHERE id = $1`, [shared]),
      CHECK_VIOLATION
    )
  })
})

test('the sharer names a user, and the import flag is never empty', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const id = await aRow(c, { order_id, imported: true })
    assert.equal(
      await codeOf(c, `UPDATE media.pdfs SET shared_at = now(), shared_by_id = $2 WHERE id = $1`, [
        id,
        anUnknownId(),
      ]),
      FOREIGN_KEY_VIOLATION
    )
    assert.equal(
      await codeOf(c, `UPDATE media.pdfs SET imported = NULL WHERE id = $1`, [id]),
      NOT_NULL_VIOLATION
    )
  })
})
