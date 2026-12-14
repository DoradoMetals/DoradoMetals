import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { LOCKS } from '#shared/testing/locks.ts'
import { rollbackIn } from '#shared/testing/rollback.ts'
import { aProduct, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { PURITY_NAMES } from '#shared/testing/purity-names.ts'
import * as orderLots from '#db/orders/lots/repo.ts'
import { AdoptAssayProposal } from '@dorado/contracts'

afterAll(async () => {
  await pool.end()
})

const inRollback = rollbackIn({ lock: LOCKS.ORDERS })

test('a bullion lot is named for its product', async () => {
  await inRollback(async (c) => {
    const product = await aProduct(c)
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withBullion(
      product,
      2
    )
    const [lot] = await orderLots.viewFor(order.id, c)
    assert.equal(lot?.name, product.name)
  })
})

// A scrap lot is named by the standard it is near and its metal, or "Scrap <metal>" when no
// standard is in reach (ruling 177). The cases are the shared PURITY_NAMES table, and the same
// table runs against orders/sql/view.sql in db/orders/tests/view.test.ts.
for (const { says, metal_id, purity, named } of PURITY_NAMES) {
  test(`view_for names ${metal_id} at ${purity ?? 'no purity'} "${named}": ${says}`, async () => {
    await inRollback(async (c) => {
      const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLines({
        metal_id,
        pre_melt: 26,
        purity,
        unit: 'g',
      })
      const [lot] = await orderLots.viewFor(order.id, c)
      assert.equal(lot?.name, named)
    })
  })
}

// adopt_assay_proposal.sql names a lot the same way, for a lot a refiner has batched. The
// statement reads only inventory.lots and the `batch` edge of inventory.lot_sources, so the
// fixture is the customer's lot, the refiner's copy and the edge between them.
async function proposedName(
  c: PoolClient,
  line: { metal_id: 'Gold' | 'Silver'; purity: number | null }
): Promise<string | undefined> {
  const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLines({
    metal_id: line.metal_id,
    pre_melt: 26,
    purity: line.purity,
    unit: 'g',
  })
  const {
    rows: [refinerLot],
  } = await c.query<{ id: string }>(
    `INSERT INTO inventory.lots (metal_id, pre_melt, post_melt, purity, quantity, unit)
     VALUES ($1, 26, 25, 0.995, 1, 'g') RETURNING id`,
    [line.metal_id]
  )
  await c.query(
    `INSERT INTO inventory.lot_sources (lot_id, source_lot_id, kind) VALUES ($1, $2, 'batch')`,
    [refinerLot!.id, order.lots[0]!.lot_id]
  )
  const proposal = AdoptAssayProposal.parse(await orderLots.adoptAssayProposal(order.id, c))
  assert.equal(proposal.lots.length, 1, 'the batched lot did not come back in the proposal')
  return proposal.lots[0]?.name
}

for (const { says, metal_id, purity, named } of PURITY_NAMES) {
  test(`adopt_assay_proposal names ${metal_id} at ${purity ?? 'no purity'} "${named}": ${says}`, async () => {
    await inRollback(async (c) => {
      assert.equal(await proposedName(c, { metal_id, purity }), named)
    })
  })
}
