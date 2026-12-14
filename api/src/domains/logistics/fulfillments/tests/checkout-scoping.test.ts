import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aCart, aUser } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'

// POST /api/fulfillments with a checkout_id is judged like the checkout it
// names: by the checkout's customer. An employee whose customer it is not
// answers 403 (the id in upper case answers the same; with the hyphens removed,
// 400), the checkout is not attached to a fulfillment and no fulfillment row is
// written. Their own customer, an owner and a customer on their own checkout
// are answered as before.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS],
  })

// An employee with a customer, a colleague with a customer, an owner; each
// customer has a purchase checkout.
async function world(c: PoolClient) {
  const me = await anEmployee(c)
  const other = await anEmployee(c)
  const owner = await anOwner(c)
  const mine = await aUser(c)
  const theirs = await aUser(c)
  await assignTo(c, 'auth.users', mine.id, me.id)
  await assignTo(c, 'auth.users', theirs.id, other.id)
  return {
    me,
    owner,
    mine,
    theirs,
    mineCart: await aCart(c, mine, { direction: 'purchase' }),
    theirCart: await aCart(c, theirs, { direction: 'purchase' }),
  }
}

const attached = async (c: PoolClient, checkout_id: string): Promise<string | null> =>
  (
    await c.query<{ fulfillment_id: string | null }>(
      `SELECT fulfillment_id FROM checkout.checkouts WHERE id = $1`,
      [checkout_id]
    )
  ).rows[0]!.fulfillment_id

const fulfillmentRows = async (c: PoolClient): Promise<number> =>
  (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM fulfillments.fulfillments`))
    .rows[0]!.n

const create = (checkout_id: string) => request(app).post('/api/fulfillments').send({ checkout_id })

test("an employee naming a colleague's customer's checkout answers 403; nothing is attached or written", async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const rowsBefore = await fulfillmentRows(c)
    await as(
      w.me,
      async () => {
        const res = await create(w.theirCart.id)
        assert.equal(
          res.status,
          403,
          `a colleague's checkout answered ${res.status}: ${res.text.slice(0, 120)}`
        )
      },
      'employee'
    )
    assert.equal(await attached(c, w.theirCart.id), null, 'the checkout was given a fulfillment')
    assert.equal(await fulfillmentRows(c), rowsBefore, 'a fulfillment row was written')
  })
})

test('the checkout id in upper case answers the same, and with its hyphens removed answers 400', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const rowsBefore = await fulfillmentRows(c)
    await as(
      w.me,
      async () => {
        const upper = await create(w.theirCart.id.toUpperCase())
        assert.equal(
          upper.status,
          403,
          `in upper case it answered ${upper.status}: ${upper.text.slice(0, 120)}`
        )
        const compact = await create(w.theirCart.id.replace(/-/g, ''))
        assert.equal(compact.status, 400, `with no hyphens it answered ${compact.status}`)
      },
      'employee'
    )
    assert.equal(await attached(c, w.theirCart.id), null, 'the checkout was given a fulfillment')
    assert.equal(await fulfillmentRows(c), rowsBefore, 'a fulfillment row was written')
  })
})

test("an employee naming their own customer's checkout attaches a fulfillment to it", async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const rowsBefore = await fulfillmentRows(c)
    await as(
      w.me,
      async () => {
        const res = await create(w.mineCart.id)
        assert.equal(
          res.status,
          200,
          `their own customer's checkout answered ${res.status}: ${res.text.slice(0, 120)}`
        )
      },
      'employee'
    )
    assert.ok(await attached(c, w.mineCart.id), 'the checkout was not given a fulfillment')
    assert.equal(await fulfillmentRows(c), rowsBefore + 1, 'no fulfillment row was written')
  })
})

test("an owner naming any customer's checkout attaches a fulfillment to it", async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.owner,
      async () => {
        const res = await create(w.theirCart.id)
        assert.equal(res.status, 200, `the owner answered ${res.status}: ${res.text.slice(0, 120)}`)
      },
      'owner'
    )
    assert.ok(await attached(c, w.theirCart.id), 'the checkout was not given a fulfillment')
  })
})

test('a customer naming their own checkout attaches a fulfillment to it', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.mine,
      async () => {
        const res = await create(w.mineCart.id)
        assert.equal(
          res.status,
          200,
          `the customer answered ${res.status}: ${res.text.slice(0, 120)}`
        )
      },
      'user'
    )
    assert.ok(await attached(c, w.mineCart.id), 'the checkout was not given a fulfillment')
  })
})
