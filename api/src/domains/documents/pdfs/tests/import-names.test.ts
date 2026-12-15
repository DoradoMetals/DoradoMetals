import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import { Direction, FulfillmentCategory } from '@dorado/contracts'
import pool from '#pool'
import { mockSessions, restoreSessions, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aProduct, aUser, anOrder } from '#shared/testing/builders/index.ts'
import {
  aFulfillmentOn,
  aPdfBody,
  documentsOf,
  importing,
  aMethodFor,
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

test('an import row is named for the kind row of its kind, for every kind of each direction and category', async () => {
  await inOrders(async (c) => {
    const user = await aUser(c)
    const product = await aProduct(c)

    for (const direction of Direction.options) {
      for (const category of FulfillmentCategory.options) {
        const order =
          direction === 'sale'
            ? await anOrder(c, user, { direction }).withBullion(product, 1)
            : await anOrder(c, user, { direction }).withLots(1)
        await aFulfillmentOn(c, order.id, await aMethodFor(c, direction, category))

        await asAdmin(TEST_ACTOR, async () => {
          const where = `${direction} ${category}`
          const kindRows = await documentsOf(app, order.id)
          assert.ok(kindRows.length > 0, `${where} lists no kind`)

          for (const kindRow of kindRows) {
            const res = await importing(app, order.id, kindRow.kind, aPdfBody(kindRow.kind))
            assert.equal(res.status, 201, `${where} ${kindRow.kind}: ${res.text}`)
            assert.equal(res.body.name, kindRow.name, `${where} ${kindRow.kind} answer`)
          }

          const list = await documentsOf(app, order.id)
          const imports = list.filter((row) => row.imported === true)
          assert.equal(imports.length, kindRows.length, `${where} imports`)
          for (const kindRow of kindRows) {
            const imported = imports.find((row) => row.kind === kindRow.kind)
            assert.ok(imported, `${where} ${kindRow.kind} has no import row`)
            assert.equal(imported.name, kindRow.name, `${where} ${kindRow.kind} row`)
          }
        })
      }
    }
  })
})
