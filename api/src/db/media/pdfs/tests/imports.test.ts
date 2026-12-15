import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { LOCKS } from '#shared/testing/locks.ts'
import { actingAs } from '#shared/testing/actor.ts'
import { rollbackIn } from '#shared/testing/rollback.ts'
import { aUser, anOrder } from '#shared/testing/builders/index.ts'
import {
  aGeneratedRow,
  anImportRow,
  kindOrder,
  stateOf,
  statesOf,
} from '#shared/testing/document-imports.ts'
import * as pdfs from '#db/media/pdfs/repo.ts'

afterAll(async () => {
  await pool.end()
})

const inRollback = rollbackIn({ lock: [LOCKS.ORDERS, LOCKS.USERS] })

type ListedImport = {
  pdf_id: string
  kind: string
  available: boolean
  imported: boolean
  size_bytes: number | null
  created_by_id: string | null
  shared_at: string | null
  shared_by_id: string | null
}

const listed = async (order_id: string, staff: boolean, c: PoolClient) =>
  (await pdfs.listedImports(order_id, staff, c)) as unknown as ListedImport[]

const anOrderId = async (c: PoolClient) =>
  (await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)).id

test('latestOfKind returns the generated row of a kind when a newer import of the kind exists', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const generated = await aGeneratedRow(c, order_id, 'invoice', 10)
    await anImportRow(c, order_id, 'invoice', { minutes_old: 0 })

    const latest = await pdfs.latestOfKind('invoice', order_id, c)
    assert.equal(latest?.id, generated)
  })
})

test('latestOfKind returns nothing for a kind the order holds only as an import', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    await anImportRow(c, order_id, 'packing_list')
    await anImportRow(c, order_id, 'packing_list', { minutes_old: 5, shared: true })

    assert.equal(await pdfs.latestOfKind('packing_list', order_id, c), null)
  })
})

test('the staff read returns the newest import of each kind, in kind order', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const kinds = await kindOrder(c)
    assert.ok(kinds.indexOf('packing_list') < kinds.indexOf('invoice'))

    const olderInvoice = await anImportRow(c, order_id, 'invoice', { minutes_old: 10 })
    const newerInvoice = await anImportRow(c, order_id, 'invoice', { minutes_old: 1 })
    const manifest = await anImportRow(c, order_id, 'packing_list', { minutes_old: 20 })
    assert.notEqual(olderInvoice, newerInvoice)

    const rows = await listed(order_id, true, c)
    assert.deepEqual(
      rows.map((row) => [row.kind, row.pdf_id]),
      [
        ['packing_list', manifest],
        ['invoice', newerInvoice],
      ]
    )
    for (const row of rows) {
      assert.equal(row.available, true, `${row.kind} row`)
      assert.equal(row.imported, true, `${row.kind} row`)
      assert.equal(row.size_bytes, 2048, `${row.kind} row`)
      assert.ok(!('id' in row), `${row.kind} row names its id`)
    }
    assert.deepEqual(
      rows.map((row) => row.kind),
      kinds.filter((kind) => rows.some((row) => row.kind === kind))
    )
  })
})

test('a read for a caller that is not staff picks the newest import first and keeps it only when shared', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const staff = await aUser(c, { role: 'employee' })
    await anImportRow(c, order_id, 'invoice', { minutes_old: 10, shared: true, sharer: staff.id })
    const newerInvoice = await anImportRow(c, order_id, 'invoice', { minutes_old: 1 })
    const manifest = await anImportRow(c, order_id, 'packing_list', {
      minutes_old: 20,
      shared: true,
      sharer: staff.id,
    })

    const rows = await listed(order_id, false, c)
    assert.deepEqual(
      rows.map((row) => [row.kind, row.pdf_id]),
      [['packing_list', manifest]]
    )
    assert.ok(rows.every((row) => row.available === true && row.imported === true))

    const everything = await listed(order_id, true, c)
    assert.deepEqual(
      everything.map((row) => row.pdf_id),
      [manifest, newerInvoice]
    )
    const shared = everything.find((row) => row.pdf_id === manifest)
    assert.equal(shared?.shared_by_id, staff.id)
    assert.ok(shared?.shared_at, 'the shared import carries no share time')
    assert.equal(everything.find((row) => row.pdf_id === newerInvoice)?.shared_at, null)
  })
})

test('a read for a caller that is not staff returns nothing while every import is internal', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    await anImportRow(c, order_id, 'invoice')
    await anImportRow(c, order_id, 'packing_list')

    assert.deepEqual(await listed(order_id, false, c), [])
    assert.equal((await listed(order_id, true, c)).length, 2)
  })
})

test('the import read holds the imports of its own order only, and no generated row', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const other_id = await anOrderId(c)
    const mine = await anImportRow(c, order_id, 'invoice')
    await anImportRow(c, other_id, 'invoice')
    await aGeneratedRow(c, order_id, 'packing_list')

    assert.deepEqual(
      (await listed(order_id, true, c)).map((row) => row.pdf_id),
      [mine]
    )
  })
})

test('share stamps a listed import with its sharer, and unshare clears both values', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const staff = await aUser(c, { role: 'employee' })
    const id = await anImportRow(c, order_id, 'invoice')
    await actingAs(c, staff.id)

    await pdfs.share(id, order_id, c)
    const shared = await stateOf(c, id)
    assert.ok(shared.shared_at instanceof Date)
    assert.equal(shared.shared_by_id, staff.id)

    await pdfs.unshare(id, order_id, c)
    const cleared = await stateOf(c, id)
    assert.equal(cleared.shared_at, null)
    assert.equal(cleared.shared_by_id, null)
  })
})

test('share and unshare write nothing for an import a newer one of its kind replaced', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const staff = await aUser(c, { role: 'employee' })
    const sharedOld = await anImportRow(c, order_id, 'invoice', {
      minutes_old: 30,
      shared: true,
      sharer: staff.id,
    })
    const internalOld = await anImportRow(c, order_id, 'packing_list', { minutes_old: 30 })
    const listedInvoice = await anImportRow(c, order_id, 'invoice', { minutes_old: 1 })
    const listedManifest = await anImportRow(c, order_id, 'packing_list', { minutes_old: 1 })
    const held = await statesOf(c, [sharedOld, internalOld, listedInvoice, listedManifest])

    await pdfs.unshare(sharedOld, order_id, c)
    await pdfs.share(internalOld, order_id, c)

    assert.deepEqual(
      await statesOf(c, [sharedOld, internalOld, listedInvoice, listedManifest]),
      held
    )
  })
})

test('share and unshare write nothing for a listed import under another order', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const other_id = await anOrderId(c)
    const staff = await aUser(c, { role: 'employee' })
    const internal = await anImportRow(c, order_id, 'invoice')
    const shared = await anImportRow(c, order_id, 'packing_list', {
      shared: true,
      sharer: staff.id,
    })
    const held = await statesOf(c, [internal, shared])

    await pdfs.share(internal, other_id, c)
    await pdfs.unshare(shared, other_id, c)

    assert.deepEqual(await statesOf(c, [internal, shared]), held)
  })
})

test('share and unshare write nothing for a generated row, whatever the order named', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const generated = await aGeneratedRow(c, order_id, 'invoice')
    const imported = await anImportRow(c, order_id, 'packing_list')
    const held = await statesOf(c, [generated, imported])

    await pdfs.share(generated, order_id, c)
    await pdfs.unshare(generated, order_id, c)

    assert.deepEqual(await statesOf(c, [generated, imported]), held)
  })
})

test('sharing one import leaves every other import of the order as it was', async () => {
  await inRollback(async (c) => {
    const order_id = await anOrderId(c)
    const target = await anImportRow(c, order_id, 'invoice')
    const sibling = await anImportRow(c, order_id, 'packing_list')
    const older = await anImportRow(c, order_id, 'invoice', { minutes_old: 20 })
    const held = await statesOf(c, [sibling, older])

    await pdfs.share(target, order_id, c)

    assert.ok((await stateOf(c, target)).shared_at instanceof Date)
    assert.deepEqual(await statesOf(c, [sibling, older]), held)
  })
})
