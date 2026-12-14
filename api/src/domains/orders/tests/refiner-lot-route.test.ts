import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aUser, anOrder } from '#shared/testing/builders/index.ts'
import { aRefinerOrder, anEmployee, anOwner } from '#shared/testing/roles.ts'

// A refiner lot is edited at its own route, PATCH /api/refining/lots/:id.
// PATCH /api/orders/lots/:id edits a lot that is on an order: an id that is
// not on orders.lots answers 404 and writes nothing, whoever holds the refiner
// order the lot is on and whoever asks.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS],
  })

// A refiner order held by `holder`, with one lot on it. The link id is the id
// of the refiner lot as the routes name it; `lot_id` is the inventory row the
// link points at.
async function aRefinerLotHeldBy(c: PoolClient, holder: string) {
  const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1, {
    metal_id: 'Gold',
    pre_melt: 10,
    purity: 0.925,
  })
  const refiner = await aRefinerOrder(c, holder)
  const lot_id = order.lots[0]!.lot_id
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO refining.lots (refining_order_id, lot_id) VALUES ($1, $2) RETURNING id`,
    [refiner.id, lot_id]
  )
  return { id: rows[0]!.id, lot_id }
}

// The whole inventory row, so "unchanged" means every column.
const rowOf = async (c: PoolClient, lot_id: string): Promise<string> =>
  JSON.stringify((await c.query(`SELECT * FROM inventory.lots WHERE id = $1`, [lot_id])).rows[0])

const purityOf = async (c: PoolClient, lot_id: string): Promise<number> =>
  Number(
    (await c.query<{ purity: string }>(`SELECT purity FROM inventory.lots WHERE id = $1`, [lot_id]))
      .rows[0]!.purity
  )

const viaOrders = (id: string) => request(app).patch(`/api/orders/lots/${id}`).send({ purity: 0.5 })
const viaRefining = (id: string) =>
  request(app).patch(`/api/refining/lots/${id}`).send({ purity: 0.5 })

test('an employee who holds the refiner order and names its lot at the orders route answers 404, and the lot is unchanged', async () => {
  await inWorld(async (c) => {
    const me = await anEmployee(c)
    const lot = await aRefinerLotHeldBy(c, me.id)
    const before = await rowOf(c, lot.lot_id)
    await as(
      me,
      async () => {
        const res = await viaOrders(lot.id)
        assert.equal(
          res.status,
          404,
          `the orders route answered ${res.status}: ${res.text.slice(0, 120)}`
        )
      },
      'employee'
    )
    assert.equal(await rowOf(c, lot.lot_id), before, 'the orders route edited a refiner lot')
  })
})

test("an employee naming a colleague's refiner lot at the orders route answers 404, and the lot is unchanged", async () => {
  await inWorld(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const lot = await aRefinerLotHeldBy(c, other.id)
    const before = await rowOf(c, lot.lot_id)
    await as(
      me,
      async () => {
        const res = await viaOrders(lot.id)
        assert.equal(
          res.status,
          404,
          `the orders route answered ${res.status}: ${res.text.slice(0, 120)}`
        )
      },
      'employee'
    )
    assert.equal(await rowOf(c, lot.lot_id), before, 'the orders route edited a refiner lot')
  })
})

test('an owner naming a refiner lot at the orders route answers 404, and the lot is unchanged', async () => {
  await inWorld(async (c) => {
    const owner = await anOwner(c)
    const other = await anEmployee(c)
    const lot = await aRefinerLotHeldBy(c, other.id)
    const before = await rowOf(c, lot.lot_id)
    await as(
      owner,
      async () => {
        const res = await viaOrders(lot.id)
        assert.equal(
          res.status,
          404,
          `the orders route answered ${res.status}: ${res.text.slice(0, 120)}`
        )
      },
      'owner'
    )
    assert.equal(await rowOf(c, lot.lot_id), before, 'the orders route edited a refiner lot')
  })
})

test('the refining route edits a refiner lot for the employee who holds the order, and refuses a colleague', async () => {
  await inWorld(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const mine = await aRefinerLotHeldBy(c, me.id)
    const theirs = await aRefinerLotHeldBy(c, other.id)
    const theirsBefore = await rowOf(c, theirs.lot_id)
    await as(
      me,
      async () => {
        const own = await viaRefining(mine.id)
        assert.equal(
          own.status,
          200,
          `the holder answered ${own.status}: ${own.text.slice(0, 120)}`
        )
        assert.equal(await purityOf(c, mine.lot_id), 0.5, 'the holder edit was not written')
        const refused = await viaRefining(theirs.id)
        assert.equal(
          refused.status,
          403,
          `a colleague answered ${refused.status}: ${refused.text.slice(0, 120)}`
        )
      },
      'employee'
    )
    assert.equal(await rowOf(c, theirs.lot_id), theirsBefore, 'a refused edit changed the lot')
  })
})

test('the refining route edits a refiner lot for an owner', async () => {
  await inWorld(async (c) => {
    const owner = await anOwner(c)
    const other = await anEmployee(c)
    const lot = await aRefinerLotHeldBy(c, other.id)
    await as(
      owner,
      async () => {
        const res = await viaRefining(lot.id)
        assert.equal(res.status, 200, `the owner answered ${res.status}: ${res.text.slice(0, 120)}`)
        assert.equal(await purityOf(c, lot.lot_id), 0.5, 'the owner edit was not written')
      },
      'owner'
    )
  })
})
