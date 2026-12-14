import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aProduct, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, aRefinerOrder, assignTo, listOf } from '#shared/testing/roles.ts'
import type { PoolClient } from 'pg'

// Ruling 155: refiner orders follow the same viewer scope as customer orders.

await mockSessions()
const { default: app } = await import('#app')

const OPTIONS = { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] }

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const world = async (c: PoolClient) => {
  const me = await anEmployee(c)
  const other = await anEmployee(c)
  const owner = await anOwner(c)
  return {
    me,
    owner,
    mine: await aRefinerOrder(c, me.id),
    theirs: await aRefinerOrder(c, other.id),
    nobodys: await aRefinerOrder(c, null),
  }
}

test('an employee listing refiner orders gets only the ones assigned to them', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, mine, theirs, nobodys } = await world(c)
    await as(
      me,
      async () => {
        const res = await request(app).get('/api/refining/orders').query({ limit: 500 })
        assert.equal(res.status, 200, res.text)
        const ids = listOf(res.body).map((o) => o.id)
        assert.ok(ids.includes(mine.id))
        assert.ok(!ids.includes(theirs.id), "the employee saw a colleague's refiner order")
        assert.ok(!ids.includes(nobodys.id), 'the employee saw an unassigned refiner order')
      },
      'employee'
    )
  }, OPTIONS)
})

test('an owner listing refiner orders gets all of them, unassigned included', async () => {
  await inPinnedTransaction(async (c) => {
    const { owner, mine, theirs, nobodys } = await world(c)
    await as(
      owner,
      async () => {
        const res = await request(app).get('/api/refining/orders').query({ limit: 500 })
        assert.equal(res.status, 200, res.text)
        const ids = listOf(res.body).map((o) => o.id)
        for (const order of [mine, theirs, nobodys]) assert.ok(ids.includes(order.id))
      },
      'owner'
    )
  }, OPTIONS)
})

test('an employee reading a refiner order not assigned to them gets 403, and its children follow', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, mine, theirs } = await world(c)
    await as(
      me,
      async () => {
        for (const path of ['', '/documents', '/settlement-lines', '/spots']) {
          const allowed = await request(app).get(`/api/refining/orders/${mine.id}${path}`)
          assert.equal(
            allowed.status,
            200,
            `assigned ${path || 'order'} answered ${allowed.status}`
          )
          const refused = await request(app).get(`/api/refining/orders/${theirs.id}${path}`)
          assert.equal(
            refused.status,
            403,
            `unassigned ${path || 'order'} answered ${refused.status}`
          )
        }
      },
      'employee'
    )
  }, OPTIONS)
})

test('an employee cannot patch or cancel a refiner order that is not assigned to them', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, theirs } = await world(c)
    await as(
      me,
      async () => {
        const patch = await request(app)
          .patch(`/api/refining/orders/${theirs.id}`)
          .send({ assay_lab: 'x' })
        assert.equal(patch.status, 403, `patch answered ${patch.status}`)
        const cancel = await request(app).post(`/api/refining/orders/${theirs.id}/cancel`).send({})
        assert.equal(cancel.status, 403, `cancel answered ${cancel.status}`)
      },
      'employee'
    )
  }, OPTIONS)
})

// Decision D2 (roles-2 round): an employee may name themself as the assignee
// when a refiner order is created, and nobody else; no rule assigns a refiner
// order, so one an employee creates, however they reach the create, is theirs
// unless an owner named someone else. The assignee of an order that exists is
// changed by an owner only.
const freshRefiner = async (c: PoolClient): Promise<string> => {
  const { rows } = await c.query<{ id: string }>(
    'SELECT id FROM refiners.refiners ORDER BY id LIMIT 1'
  )
  assert.ok(rows[0], 'the test database has no refiner')
  // Batches and sales pool onto the refiner's one open sell order; none open
  // means they create one.
  await c.query(
    `UPDATE refining.orders SET cancelled_at = now()
      WHERE refiner_id = $1 AND direction = 'sell' AND sent_at IS NULL AND cancelled_at IS NULL`,
    [rows[0].id]
  )
  return rows[0].id
}

const refiningOrderCount = async (c: PoolClient): Promise<number> =>
  (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM refining.orders`)).rows[0]!.n

const readsBack = async (id: string) => {
  const read = await request(app).get(`/api/refining/orders/${id}`)
  assert.equal(read.status, 200, `the employee cannot read the order they made: ${read.status}`)
  const listed = await request(app).get('/api/refining/orders').query({ limit: 500 })
  assert.equal(listed.status, 200, listed.text)
  assert.ok(
    listOf(listed.body).some((order) => order.id === id),
    'the order the employee made is not in their list'
  )
}

test('a refiner order an employee creates naming no assignee is assigned to them, and they read it back', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    await as(
      me,
      async () => {
        for (const direction of ['buy', 'sell']) {
          const made = await request(app)
            .post('/api/refining/orders')
            .send({ refiner_id, direction })
          assert.equal(made.status, 201, made.text)
          assert.equal(
            made.body.assigned_to_id,
            me.id,
            `a ${direction} order made by the employee is nobody’s`
          )
          await readsBack(made.body.id)
        }
      },
      'employee'
    )
  }, OPTIONS)
})

test('an employee naming themself as the assignee on a refiner order create gets 201 and the order names them', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    await as(
      me,
      async () => {
        const made = await request(app)
          .post('/api/refining/orders')
          .send({ refiner_id, direction: 'buy', assigned_to_id: me.id })
        assert.equal(made.status, 201, made.text)
        assert.equal(made.body.assigned_to_id, me.id)
        await readsBack(made.body.id)
      },
      'employee'
    )
  }, OPTIONS)
})

test('an employee naming anyone but themself on a refiner order create is refused with 403 and writes no order', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const colleague = await anEmployee(c)
    const owner = await anOwner(c)
    const refiner_id = await freshRefiner(c)
    const before = await refiningOrderCount(c)
    await as(
      me,
      async () => {
        // null is a way to name nobody: an employee may name themself only.
        for (const assigned_to_id of [colleague.id, owner.id, null]) {
          const refused = await request(app)
            .post('/api/refining/orders')
            .send({ refiner_id, direction: 'buy', assigned_to_id })
          assert.equal(refused.status, 403, refused.text)
          assert.equal(refused.body.success, false)
          assert.ok(refused.body?.error?.message, 'the refusal carries no message')
        }
      },
      'employee'
    )
    assert.equal(await refiningOrderCount(c), before, 'a refused create wrote an order anyway')
  }, OPTIONS)
})

test('an owner naming an employee on a refiner order create still assigns it to them', async () => {
  await inPinnedTransaction(async (c) => {
    const owner = await anOwner(c)
    const employee = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    await as(
      owner,
      async () => {
        const made = await request(app)
          .post('/api/refining/orders')
          .send({ refiner_id, direction: 'buy', assigned_to_id: employee.id })
        assert.equal(made.status, 201, made.text)
        assert.equal(made.body.assigned_to_id, employee.id)
      },
      'owner'
    )
  }, OPTIONS)
})

const aDeliveredPurchase = async (c: PoolClient, assignee: string) => {
  const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
    .withLots(1, { metal_id: 'Gold', pre_melt: 10, purity: 0.9, unit: 't oz' })
    .withFulfillment()
  await c.query(
    `UPDATE shipping.shipments s
        SET shipping_status = 'Delivered', delivered_at = now()
       FROM fulfillments.shipments fs
       JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
      WHERE fs.shipment_id = s.id AND f.order_id = $1`,
    [order.id]
  )
  await assignTo(c, 'orders.orders', order.id, assignee)
  return order
}

test('the refiner order an employee’s batch creates is assigned to them', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    const order = await aDeliveredPurchase(c, me.id)
    await as(
      me,
      async () => {
        const batched = await request(app)
          .post('/api/refining/orders/batch')
          .send({ refiner_id, order_ids: [order.id] })
        assert.equal(batched.status, 201, batched.text)
        assert.equal(batched.body.taken, 1)
        assert.equal(batched.body.order.assigned_to_id, me.id, 'the batch order is nobody’s')
        await readsBack(batched.body.order.id)
      },
      'employee'
    )
  }, OPTIONS)
})

test('the refiner order an employee’s Create Sale makes is assigned to them', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    const order = await aDeliveredPurchase(c, me.id)
    await as(
      me,
      async () => {
        const made = await request(app)
          .post(`/api/orders/${order.id}/refining-sale`)
          .send({ refiner_id })
        assert.equal(made.status, 201, made.text)
        assert.equal(made.body.assigned_to_id, me.id, 'the sell order is nobody’s')
        await readsBack(made.body.id)
      },
      'employee'
    )
  }, OPTIONS)
})

test('the refiner order an employee’s supply makes is assigned to them', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    const product = await aProduct(c, { metal_id: 'Gold', content: 1 })
    const order = await anOrder(c, await aUser(c), { direction: 'sale' }).withBullion(product, 2)
    await assignTo(c, 'orders.orders', order.id, me.id)
    await as(
      me,
      async () => {
        const made = await request(app).post(`/api/orders/${order.id}/supply`).send({ refiner_id })
        assert.equal(made.status, 201, made.text)
        assert.equal(made.body.assigned_to_id, me.id, 'the buy order is nobody’s')
        await readsBack(made.body.id)
      },
      'employee'
    )
  }, OPTIONS)
})

test('an employee cannot reassign a refiner order that exists, not even to themself', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const mine = await aRefinerOrder(c, me.id)
    await as(
      me,
      async () => {
        for (const assigned_to_id of [me.id, other.id, null]) {
          const res = await request(app)
            .patch(`/api/refining/orders/${mine.id}`)
            .send({ assigned_to_id })
          assert.equal(res.status, 403, `naming ${assigned_to_id} answered ${res.status}`)
        }
      },
      'employee'
    )
    const { rows } = await c.query<{ assigned_to_id: string | null }>(
      `SELECT assigned_to_id FROM refining.orders WHERE id = $1`,
      [mine.id]
    )
    assert.equal(rows[0]?.assigned_to_id, me.id, 'a refused patch moved the refiner order')
  }, OPTIONS)
})

// B5: a lot of a colleague's order is not taken onto a refiner order the
// employee makes, whether named at the create or added after.
const anOpenSellOrder = async (
  c: PoolClient,
  refiner_id: string,
  assignee: string | null
): Promise<string> =>
  (
    await c.query<{ id: string }>(
      `INSERT INTO refining.orders (refiner_id, direction, assigned_to_id)
       VALUES ($1, 'sell', $2) RETURNING id`,
      [refiner_id, assignee]
    )
  ).rows[0]!.id

// Refiner lots minted from these customer lots (batching copies a lot and
// links the copy, so the link row never holds the customer's own lot id).
const batchedFrom = async (c: PoolClient, lot_ids: string[]): Promise<number> =>
  (
    await c.query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM inventory.lot_sources s
         JOIN refining.lots rl ON rl.lot_id = s.lot_id
        WHERE s.kind = 'batch' AND s.source_lot_id = ANY($1::uuid[])`,
      [lot_ids]
    )
  ).rows[0]!.n

const linesOn = async (c: PoolClient, refining_order_id: string): Promise<number> =>
  (
    await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM refining.lots WHERE refining_order_id = $1`,
      [refining_order_id]
    )
  ).rows[0]!.n

test("an employee does not name a colleague's on-hand lot when they create a refiner order", async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    const theirs = await aDeliveredPurchase(c, other.id)
    const mine = await aDeliveredPurchase(c, me.id)
    const theirLot = theirs.lots[0]!.lot_id
    const before = await refiningOrderCount(c)
    await as(
      me,
      async () => {
        const refused = await request(app)
          .post('/api/refining/orders')
          .send({ refiner_id, direction: 'sell', lot_ids: [theirLot] })
        assert.equal(refused.status, 403, `a colleague's lot answered ${refused.status}`)
        assert.equal(await batchedFrom(c, [theirLot]), 0, 'the colleague’s lot was taken anyway')
        assert.equal(await refiningOrderCount(c), before, 'a refused create wrote an order')

        const own = await request(app)
          .post('/api/refining/orders')
          .send({ refiner_id, direction: 'sell', lot_ids: [mine.lots[0]!.lot_id] })
        assert.equal(
          own.status,
          201,
          `a lot of their own order answered ${own.status}: ${own.text}`
        )
        assert.equal(own.body.assigned_to_id, me.id)
      },
      'employee'
    )
  }, OPTIONS)
})

test("an employee does not add a colleague's on-hand lot to a refiner order of their own", async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    const theirs = await aDeliveredPurchase(c, other.id)
    const mine = await aDeliveredPurchase(c, me.id)
    const theirLot = theirs.lots[0]!.lot_id
    const open = await anOpenSellOrder(c, refiner_id, me.id)
    await as(
      me,
      async () => {
        const refused = await request(app)
          .post(`/api/refining/orders/${open}/lots`)
          .send({ lot_ids: [theirLot] })
        assert.equal(refused.status, 403, `a colleague's lot answered ${refused.status}`)
        assert.equal(await batchedFrom(c, [theirLot]), 0, 'the colleague’s lot was taken anyway')
        assert.equal(await linesOn(c, open), 0)

        const own = await request(app)
          .post(`/api/refining/orders/${open}/lots`)
          .send({ lot_ids: [mine.lots[0]!.lot_id] })
        assert.equal(
          own.status,
          201,
          `a lot of their own order answered ${own.status}: ${own.text}`
        )
        assert.equal(await linesOn(c, open), 1)
      },
      'employee'
    )
  }, OPTIONS)
})

// B6: one open sell order per refiner. A batch or a Create Sale from an
// employee goes into it only when it is theirs; it is never a way to read, or
// to write into, a refiner order they cannot GET.
test("an employee's batch does not go into the open sell order of a colleague or of nobody", async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    const order = await aDeliveredPurchase(c, me.id)
    const open = await anOpenSellOrder(c, refiner_id, other.id)
    await as(
      me,
      async () => {
        for (const holder of [other.id, null]) {
          await assignTo(c, 'refining.orders', open, holder)
          for (const grain of [{ order_ids: [order.id] }, { lot_ids: [order.lots[0]!.lot_id] }]) {
            const refused = await request(app)
              .post('/api/refining/orders/batch')
              .send({ refiner_id, ...grain })
            assert.equal(refused.status, 403, `open order of ${holder} answered ${refused.status}`)
            assert.equal(refused.body.order, undefined, 'the refusal carries the refiner order')
            assert.equal(await linesOn(c, open), 0, 'the lot went into the open sell order')
          }
        }
      },
      'employee'
    )
  }, OPTIONS)
})

test("an employee's Create Sale does not go into the open sell order of a colleague or of nobody", async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    const order = await aDeliveredPurchase(c, me.id)
    const open = await anOpenSellOrder(c, refiner_id, other.id)
    await as(
      me,
      async () => {
        for (const holder of [other.id, null]) {
          await assignTo(c, 'refining.orders', open, holder)
          const refused = await request(app)
            .post(`/api/orders/${order.id}/refining-sale`)
            .send({ refiner_id })
          assert.equal(refused.status, 403, `open order of ${holder} answered ${refused.status}`)
          assert.equal(refused.body.id, undefined, 'the refusal carries the refiner order')
          assert.equal(refused.body.lots, undefined, 'the refusal carries the refiner order lots')
          assert.equal(await linesOn(c, open), 0, 'the lot went into the open sell order')
        }
      },
      'employee'
    )
  }, OPTIONS)
})

test('an employee batches and sells into the open sell order that is theirs, and an owner into any', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const other = await anEmployee(c)
    const owner = await anOwner(c)
    const refiner_id = await freshRefiner(c)
    const first = await aDeliveredPurchase(c, me.id)
    const second = await aDeliveredPurchase(c, me.id)
    const third = await aDeliveredPurchase(c, other.id)
    const open = await anOpenSellOrder(c, refiner_id, me.id)
    await as(
      me,
      async () => {
        const batched = await request(app)
          .post('/api/refining/orders/batch')
          .send({ refiner_id, order_ids: [first.id] })
        assert.equal(batched.status, 201, batched.text)
        assert.equal(batched.body.order.id, open, 'the batch did not pool onto their open order')
        const sold = await request(app)
          .post(`/api/orders/${second.id}/refining-sale`)
          .send({ refiner_id })
        assert.equal(sold.status, 201, sold.text)
        assert.equal(sold.body.id, open, 'the sale did not pool onto their open order')
      },
      'employee'
    )
    await as(
      owner,
      async () => {
        const batched = await request(app)
          .post('/api/refining/orders/batch')
          .send({ refiner_id, order_ids: [third.id] })
        assert.equal(batched.status, 201, batched.text)
        assert.equal(batched.body.order.id, open, 'the owner did not pool onto the open order')
        assert.equal(batched.body.order.assigned_to_id, me.id, 'the owner took the order over')
      },
      'owner'
    )
  }, OPTIONS)
})

// S1 (ruling 156): every assignment writes one crm.assignments row, with no
// rule when the creator or an owner chose it. A refiner order is no exception.
const assignmentsOf = async (c: PoolClient, refining_order_id: string) =>
  (
    await c.query<{ assigned_to_id: string | null; rule_id: string | null }>(
      `SELECT assigned_to_id, rule_id FROM crm.assignments
        WHERE refining_order_id = $1 ORDER BY assigned_at, id`,
      [refining_order_id]
    )
  ).rows

const assertOneRow = async (c: PoolClient, id: string, assignee: string) => {
  const rows = await assignmentsOf(c, id)
  assert.equal(rows.length, 1, `the refiner order has ${rows.length} crm.assignments rows`)
  assert.equal(rows[0]?.assigned_to_id, assignee)
  assert.equal(rows[0]?.rule_id, null)
}

test('a refiner order an employee creates leaves one assignment row naming them', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    await as(
      me,
      async () => {
        const made = await request(app)
          .post('/api/refining/orders')
          .send({ refiner_id, direction: 'buy' })
        assert.equal(made.status, 201, made.text)
        await assertOneRow(c, made.body.id, me.id)
      },
      'employee'
    )
  }, OPTIONS)
})

test('a refiner order an owner creates naming an assignee leaves one assignment row', async () => {
  await inPinnedTransaction(async (c) => {
    const owner = await anOwner(c)
    const employee = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    await as(
      owner,
      async () => {
        const made = await request(app)
          .post('/api/refining/orders')
          .send({ refiner_id, direction: 'buy', assigned_to_id: employee.id })
        assert.equal(made.status, 201, made.text)
        await assertOneRow(c, made.body.id, employee.id)
      },
      'owner'
    )
  }, OPTIONS)
})

test('the refiner order an employee’s batch creates leaves one assignment row naming them', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    const order = await aDeliveredPurchase(c, me.id)
    await as(
      me,
      async () => {
        const batched = await request(app)
          .post('/api/refining/orders/batch')
          .send({ refiner_id, order_ids: [order.id] })
        assert.equal(batched.status, 201, batched.text)
        await assertOneRow(c, batched.body.order.id, me.id)
      },
      'employee'
    )
  }, OPTIONS)
})

test('the refiner order an employee’s supply makes leaves one assignment row naming them', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    const product = await aProduct(c, { metal_id: 'Gold', content: 1 })
    const order = await anOrder(c, await aUser(c), { direction: 'sale' }).withBullion(product, 2)
    await assignTo(c, 'orders.orders', order.id, me.id)
    await as(
      me,
      async () => {
        const made = await request(app).post(`/api/orders/${order.id}/supply`).send({ refiner_id })
        assert.equal(made.status, 201, made.text)
        await assertOneRow(c, made.body.id, me.id)
      },
      'employee'
    )
  }, OPTIONS)
})

test('the refiner order an employee’s Create Sale makes leaves one assignment row naming them', async () => {
  await inPinnedTransaction(async (c) => {
    const me = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    const order = await aDeliveredPurchase(c, me.id)
    await as(
      me,
      async () => {
        const made = await request(app)
          .post(`/api/orders/${order.id}/refining-sale`)
          .send({ refiner_id })
        assert.equal(made.status, 201, made.text)
        await assertOneRow(c, made.body.id, me.id)
      },
      'employee'
    )
  }, OPTIONS)
})

// S4: work is assigned to staff. A customer is not staff.
test('an owner naming a customer as the assignee of a refiner order is refused and writes no order', async () => {
  await inPinnedTransaction(async (c) => {
    const owner = await anOwner(c)
    const customer = await aUser(c)
    const refiner_id = await freshRefiner(c)
    const before = await refiningOrderCount(c)
    await as(
      owner,
      async () => {
        const refused = await request(app)
          .post('/api/refining/orders')
          .send({ refiner_id, direction: 'buy', assigned_to_id: customer.id })
        assert.ok(
          [400, 422].includes(refused.status),
          `answered ${refused.status}: ${refused.text}`
        )
      },
      'owner'
    )
    assert.equal(await refiningOrderCount(c), before, 'a refused create wrote an order anyway')
  }, OPTIONS)
})
