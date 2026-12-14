import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import * as inputs from '#documents/pdfs/order-inputs.ts'
import {
  buildPackingListHtml,
  buildReturnPackingListHtml,
} from '#documents/pdfs/render/documents/shipment-manifest.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { rollbackIn } from '#shared/testing/rollback.ts'
import { aUser, anOrder } from '#shared/testing/builders/index.ts'

afterAll(async () => {
  await pool.end()
})

const inOrders = rollbackIn({ lock: LOCKS.ORDERS })

// Staging, 2026-12-13: a shipment manifest read "Gold" for a 26.0 g line at 56.3% and
// "18K Gold" for the 73.0% line. The line name is the order view's, so this is the document's
// own read (the inputs the PDF renders from), and the HTML built from it - not a PDF render.
// A scrap line with no standard in reach reads "Scrap Gold", never the bare metal (ruling 177).
test('a shipment manifest names its scrap lines 14K Gold, 18K Gold and Scrap Gold', async () => {
  await inOrders(async (c: PoolClient) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
      .withLines(
        { metal_id: 'Gold', pre_melt: 26, purity: 0.563, premium: 0.9, unit: 'g' },
        { metal_id: 'Gold', pre_melt: 26, purity: 0.73, premium: 0.9, unit: 'g' },
        { metal_id: 'Gold', pre_melt: 26, purity: 0.65, premium: 0.9, unit: 'g' }
      )
      .withSpots({ bid: 100 })
    await c.query('UPDATE orders.orders SET spots_locked = true WHERE id = $1', [order.id])

    const own = await inputs.packingListInputs(order.id, c)
    assert.deepEqual(own.order.lots.map((line) => line.name).sort(), [
      '14K Gold',
      '18K Gold',
      'Scrap Gold',
    ])

    for (const [document, html] of [
      ['shipment manifest', buildPackingListHtml(own)],
      ['return shipment manifest', buildReturnPackingListHtml(own)],
    ]) {
      for (const name of ['14K Gold', '18K Gold', 'Scrap Gold']) {
        assert.ok(html.includes(name), `the ${document} does not carry a line named ${name}`)
      }
    }
  })
})
