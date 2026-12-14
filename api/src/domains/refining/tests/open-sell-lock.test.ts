import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { Response } from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'
import { recordStatements, transactionsIn } from '#shared/testing/statement-log.ts'

// Round 4, rule 5: the open sell order of a refiner is read FOR UPDATE inside
// the transaction that adds the lots, and the rule that decides whether the
// caller may pool into it runs there. A read before the transaction can be
// stale by the time the lots are written (an owner may have reassigned the
// order in between); a read that locks the row cannot.
//
// A second connection cannot prove this here: every test runs in one
// transaction that is rolled back, so another connection cannot see the open
// order. These tests instead read the statements the request sent, in order,
// on the connection it used.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] })

const READS_OPEN_SELL = (sql: string) =>
  /refining\.orders/i.test(sql) &&
  /direction\s*=\s*'sell'/i.test(sql) &&
  /sent_at\s+IS\s+NULL/i.test(sql) &&
  /cancelled_at\s+IS\s+NULL/i.test(sql) &&
  !/^\s*(INSERT|UPDATE|WITH)/i.test(sql)
const WRITES_LOTS = (sql: string) => /INSERT\s+INTO\s+refining\.lots/i.test(sql)

const lockedReadsOf = (log: string[]) =>
  transactionsIn(log).flatMap((span) =>
    log
      .map((sql, at) => ({ sql, at }))
      .filter(({ sql, at }) => at > span.from && at < span.to && READS_OPEN_SELL(sql))
      .filter(({ sql }) => /FOR\s+UPDATE/i.test(sql))
      .map(({ at }) => ({ at, span }))
  )

const freshRefiner = async (c: PoolClient): Promise<string> => {
  const { rows } = await c.query<{ id: string }>(
    'SELECT id FROM refiners.refiners ORDER BY id LIMIT 1'
  )
  assert.ok(rows[0], 'the test database has no refiner')
  await c.query(
    `UPDATE refining.orders SET cancelled_at = now()
      WHERE refiner_id = $1 AND direction = 'sell' AND sent_at IS NULL AND cancelled_at IS NULL`,
    [rows[0].id]
  )
  return rows[0].id
}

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

// The two ways lots are pooled into the open sell order.
const WAYS: [string, (order_id: string, refiner_id: string) => Promise<Response>][] = [
  [
    'a batch',
    (order_id, refiner_id) =>
      request(app)
        .post('/api/refining/orders/batch')
        .send({ refiner_id, order_ids: [order_id] }),
  ],
  [
    'a Create Sale',
    (order_id, refiner_id) =>
      request(app).post(`/api/orders/${order_id}/refining-sale`).send({ refiner_id }),
  ],
]

for (const [what, send] of WAYS) {
  test(`${what} reads the open sell order FOR UPDATE inside the transaction that adds the lots`, async () => {
    await inWorld(async (c) => {
      const me = await anEmployee(c)
      const refiner_id = await freshRefiner(c)
      const order = await aDeliveredPurchase(c, me.id)
      await anOpenSellOrder(c, refiner_id, me.id)
      const log: string[] = []
      const stop = recordStatements(log)
      try {
        await as(
          me,
          async () => {
            const res = await send(order.id, refiner_id)
            assert.equal(res.status, 201, `${what} answered ${res.status}: ${res.text}`)
          },
          'employee'
        )
      } finally {
        stop()
      }
      const locked = lockedReadsOf(log)
      assert.ok(
        locked.length > 0,
        `${what} did not read the open sell order FOR UPDATE inside a transaction`
      )
      const write = log.findIndex(WRITES_LOTS)
      assert.ok(write >= 0, `${what} wrote no lots`)
      assert.ok(
        locked.some(({ at, span }) => at < write && write < span.to),
        `${what} added the lots outside the transaction that locked the open sell order, or before it`
      )
    })
  })

  test(`${what} into the open sell order of a colleague is refused inside the transaction that locked it, with nothing written`, async () => {
    await inWorld(async (c) => {
      const me = await anEmployee(c)
      const other = await anEmployee(c)
      const refiner_id = await freshRefiner(c)
      const order = await aDeliveredPurchase(c, me.id)
      await anOpenSellOrder(c, refiner_id, other.id)
      const log: string[] = []
      const stop = recordStatements(log)
      try {
        await as(
          me,
          async () => {
            const res = await send(order.id, refiner_id)
            assert.equal(res.status, 403, `${what} answered ${res.status}: ${res.text}`)
          },
          'employee'
        )
      } finally {
        stop()
      }
      const locked = lockedReadsOf(log)
      assert.ok(
        locked.length > 0,
        `${what} did not read the open sell order FOR UPDATE inside a transaction`
      )
      assert.ok(
        locked.every(({ span }) => span.ended === 'ROLLBACK'),
        `${what} was refused outside the transaction that locked the open sell order`
      )
      assert.equal(log.findIndex(WRITES_LOTS), -1, `${what} wrote lots into the colleague's order`)
    })
  })

  test(`${what} by an owner into any open sell order reads it FOR UPDATE inside the transaction too`, async () => {
    await inWorld(async (c) => {
      const owner = await anOwner(c)
      const other = await anEmployee(c)
      const refiner_id = await freshRefiner(c)
      const order = await aDeliveredPurchase(c, other.id)
      await anOpenSellOrder(c, refiner_id, other.id)
      const log: string[] = []
      const stop = recordStatements(log)
      try {
        await as(
          owner,
          async () => {
            const res = await send(order.id, refiner_id)
            assert.equal(res.status, 201, `${what} answered ${res.status}: ${res.text}`)
          },
          'owner'
        )
      } finally {
        stop()
      }
      const write = log.findIndex(WRITES_LOTS)
      assert.ok(write >= 0, `${what} wrote no lots`)
      assert.ok(
        lockedReadsOf(log).some(({ at, span }) => at < write && write < span.to),
        `${what} added the lots outside the transaction that locked the open sell order, or before it`
      )
    })
  })
}

// Round 5, rule 6: the create of a sell order takes the same lock for the same
// reason. Two creates for one refiner meet at its one open sell order, and the
// check that refuses the second runs on the row the first one locked, inside
// the transaction that would otherwise insert the order.
const WRITES_ORDER = (sql: string) => /INSERT\s+INTO\s+refining\.orders/i.test(sql)

const createSell = (refiner_id: string) =>
  request(app).post('/api/refining/orders').send({ refiner_id, direction: 'sell' })

test('a sell order create reads the open sell order FOR UPDATE inside the transaction that inserts the order', async () => {
  await inWorld(async (c) => {
    const me = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    const log: string[] = []
    const stop = recordStatements(log)
    try {
      await as(
        me,
        async () => {
          const res = await createSell(refiner_id)
          assert.equal(res.status, 201, `a sell order create answered ${res.status}: ${res.text}`)
        },
        'employee'
      )
    } finally {
      stop()
    }
    const write = log.findIndex(WRITES_ORDER)
    assert.ok(write >= 0, 'the create inserted no order')
    const locked = lockedReadsOf(log)
    assert.ok(
      locked.length > 0,
      'the create did not read the open sell order FOR UPDATE inside a transaction'
    )
    assert.ok(
      locked.some(({ at, span }) => at < write && write < span.to),
      'the create inserted the order outside the transaction that locked the open sell order, or before it'
    )
  })
})

test('a sell order create while one is open is refused with 409 inside the transaction that locked it, with nothing written', async () => {
  await inWorld(async (c) => {
    const me = await anEmployee(c)
    const refiner_id = await freshRefiner(c)
    await anOpenSellOrder(c, refiner_id, me.id)
    const log: string[] = []
    const stop = recordStatements(log)
    try {
      await as(
        me,
        async () => {
          const res = await createSell(refiner_id)
          assert.equal(
            res.status,
            409,
            `a second sell order create answered ${res.status}: ${res.text}`
          )
        },
        'employee'
      )
    } finally {
      stop()
    }
    const locked = lockedReadsOf(log)
    assert.ok(
      locked.length > 0,
      'the create did not read the open sell order FOR UPDATE inside a transaction'
    )
    assert.ok(
      locked.every(({ span }) => span.ended === 'ROLLBACK'),
      'the create was refused outside the transaction that locked the open sell order'
    )
    assert.equal(log.findIndex(WRITES_ORDER), -1, 'a refused create inserted an order')
  })
})
