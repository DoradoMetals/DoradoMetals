import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { inRollback } from '#shared/testing/rollback.ts'
import * as purityLabels from '#db/metals/purity-labels/repo.ts'

afterAll(async () => {
  await pool.end()
})

test('every purity label is readable, in metal then purity order', async () => {
  await inRollback(async (c: PoolClient) => {
    const rows = await purityLabels.list(c)
    assert.ok(rows.length > 0, 'metals.purity_labels holds rows and the repo returned none')
    assert.equal(rows[0]?.metal_id, 'Gold', 'the list is not in metals.metals.sort_order')
    for (const row of rows) {
      assert.ok(row.label, 'a purity label carries no label')
      assert.ok(Number(row.purity) > 0, `${row.label} carries no purity`)
    }
  })
})

// A standard reaches half the distance to its metal's next standard, capped at 0.03 (ruling 177;
// migration 176 capped it at 0.02). Gold's 24K and 22K sit 0.0832 apart so the cap binds on all
// five; silver's Sterling and .900 sit 0.025 apart, platinum's two 0.05, so those reach less.
// The reach is DATA, so this reads the table: it fails until the migration that widens it has
// run on this database.
test('each standard reaches half way to its next standard, capped at 0.03', async () => {
  await inRollback(async (c: PoolClient) => {
    const rows = await purityLabels.list(c)
    const reach = Object.fromEntries(
      rows.map((row) => [`${row.metal_id} ${row.label}`, Number(row.tolerance)])
    )
    assert.deepEqual(reach, {
      'Gold 24K': 0.03,
      'Gold 22K': 0.03,
      'Gold 18K': 0.03,
      'Gold 14K': 0.03,
      'Gold 10K': 0.03,
      'Silver .999': 0.03,
      'Silver Sterling': 0.0125,
      'Silver .900': 0.0125,
      'Silver .800': 0.03,
      'Platinum .950': 0.025,
      'Platinum .900': 0.025,
      'Palladium .950': 0.03,
      'Palladium .500': 0.03,
    })
  })
})
