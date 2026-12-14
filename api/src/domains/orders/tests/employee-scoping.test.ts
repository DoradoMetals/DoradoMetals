import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import {
  aHandover,
  aProduct,
  aUser,
  anAddress,
  anOrder,
  paymentMethodId,
  saleServiceId,
} from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo, listOf } from '#shared/testing/roles.ts'
import type { PoolClient } from 'pg'

// Ruling 155: an employee sees only the orders assigned to them; an owner
// sees all. Rows reached through the order follow the order (ruling 155/156).

await mockSessions()
const { default: app } = await import('#app')

const OPTIONS = { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.USERS] }

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const world = async (c: PoolClient) => {
  const customer = await aUser(c)
  const me = await anEmployee(c)
  const other = await anEmployee(c)
  const owner = await anOwner(c)
  const mine = await anOrder(c, customer, { direction: 'purchase' }).withLots(1).withSpots()
  const theirs = await anOrder(c, customer, { direction: 'purchase' }).withLots(1).withSpots()
  const nobodys = await anOrder(c, customer, { direction: 'purchase' }).withLots(1).withSpots()
  await assignTo(c, 'orders.orders', mine.id, me.id)
  await assignTo(c, 'orders.orders', theirs.id, other.id)
  return { me, other, owner, mine, theirs, nobodys }
}

test('an employee listing orders gets only the orders assigned to them', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, mine, theirs, nobodys } = await world(c)
    await as(
      me,
      async () => {
        const res = await request(app).get('/api/orders?direction=purchase&limit=500')
        assert.equal(res.status, 200, res.text)
        const ids = listOf(res.body).map((o) => o.id)
        assert.ok(ids.includes(mine.id), 'the employee lost their own order')
        assert.ok(!ids.includes(theirs.id), "the employee saw a colleague's order")
        assert.ok(!ids.includes(nobodys.id), 'the employee saw an unassigned order')
        for (const row of listOf(res.body) as { assigned_to_id?: string | null }[]) {
          assert.equal(row.assigned_to_id, me.id, 'a listed order is not assigned to the viewer')
        }
      },
      'employee'
    )
  }, OPTIONS)
})

test('an employee cannot widen the list with assigned_to_id', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, other, theirs } = await world(c)
    await as(
      me,
      async () => {
        const res = await request(app).get(
          `/api/orders?direction=purchase&limit=500&assigned_to_id=${other.id}`
        )
        assert.equal(res.status, 200, res.text)
        assert.ok(
          !listOf(res.body).some((o) => o.id === theirs.id),
          'the filter overrode the scope'
        )
      },
      'employee'
    )
  }, OPTIONS)
})

test('an owner listing orders gets every order, unassigned ones included', async () => {
  await inPinnedTransaction(async (c) => {
    const { owner, mine, theirs, nobodys } = await world(c)
    await as(
      owner,
      async () => {
        const res = await request(app).get('/api/orders?direction=purchase&limit=500')
        assert.equal(res.status, 200, res.text)
        const ids = listOf(res.body).map((o) => o.id)
        for (const order of [mine, theirs, nobodys]) {
          assert.ok(ids.includes(order.id), `the owner is missing order ${order.id}`)
        }
      },
      'owner'
    )
  }, OPTIONS)
})

test('an employee reading an order not assigned to them is refused with 403', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, theirs, nobodys } = await world(c)
    await as(
      me,
      async () => {
        for (const order of [theirs, nobodys]) {
          const res = await request(app).get(`/api/orders/${order.id}`)
          assert.equal(res.status, 403, `answered ${res.status} for an unassigned order`)
        }
      },
      'employee'
    )
  }, OPTIONS)
})

test('an employee reading an order assigned to them gets 200', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, mine } = await world(c)
    await as(
      me,
      async () => {
        const res = await request(app).get(`/api/orders/${mine.id}`)
        assert.equal(res.status, 200, res.text)
      },
      'employee'
    )
  }, OPTIONS)
})

test('the notes, activity, documents and spots of an order follow the order', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, mine, theirs } = await world(c)
    await as(
      me,
      async () => {
        for (const child of ['notes', 'activity', 'documents', 'spots']) {
          const allowed = await request(app).get(`/api/orders/${mine.id}/${child}`)
          assert.equal(
            allowed.status,
            200,
            `${child} of an assigned order answered ${allowed.status}`
          )
          const refused = await request(app).get(`/api/orders/${theirs.id}/${child}`)
          assert.equal(
            refused.status,
            403,
            `${child} of an unassigned order answered ${refused.status}`
          )
        }
      },
      'employee'
    )
  }, OPTIONS)
})

test('an owner reads any order and its children', async () => {
  await inPinnedTransaction(async (c) => {
    const { owner, nobodys } = await world(c)
    await as(
      owner,
      async () => {
        for (const path of ['', '/notes', '/activity', '/documents']) {
          const res = await request(app).get(`/api/orders/${nobodys.id}${path}`)
          assert.equal(
            res.status,
            200,
            `owner read of ${path || 'the order'} answered ${res.status}`
          )
        }
      },
      'owner'
    )
  }, OPTIONS)
})

test('an employee cannot write to an order that is not assigned to them', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, theirs } = await world(c)
    await as(
      me,
      async () => {
        const res = await request(app).patch(`/api/orders/${theirs.id}`).send({ notes: 'mine now' })
        assert.equal(res.status, 403, `answered ${res.status}`)
        const note = await request(app).post(`/api/orders/${theirs.id}/notes`).send({ body: 'hi' })
        assert.equal(note.status, 403, `a note on an unassigned order answered ${note.status}`)
      },
      'employee'
    )
  }, OPTIONS)
})

test("an order's payments follow the order", async () => {
  await inPinnedTransaction(async (c) => {
    const { me, owner, mine, theirs } = await world(c)
    await as(
      me,
      async () => {
        const allowed = await request(app).get(`/api/payments/view/${mine.id}`)
        assert.notEqual(
          allowed.status,
          403,
          `payments of an assigned order answered ${allowed.status}`
        )
        const refused = await request(app).get(`/api/payments/view/${theirs.id}`)
        assert.equal(
          refused.status,
          403,
          `payments of an unassigned order answered ${refused.status}`
        )
      },
      'employee'
    )
    await as(
      owner,
      async () => {
        const res = await request(app).get(`/api/payments/view/${theirs.id}`)
        assert.notEqual(res.status, 403)
      },
      'owner'
    )
  }, OPTIONS)
})

test('search finds an employee only the orders assigned to them; an owner, all', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, owner, mine, theirs } = await world(c)
    const numberOf = async (id: string) =>
      (
        await c.query<{ number: string }>(`SELECT number::text FROM orders.orders WHERE id = $1`, [
          id,
        ])
      ).rows[0]!.number
    const hits = async (id: string) =>
      (
        (
          await request(app)
            .get('/api/search')
            .query({ q: `PO-${await numberOf(id)}` })
        ).body as {
          kind: string
          id: string
        }[]
      )
        .filter((h) => h.kind === 'order')
        .map((h) => h.id)
    await as(
      me,
      async () => {
        assert.ok(
          (await hits(mine.id)).includes(mine.id),
          'the employee cannot find their own order'
        )
        assert.ok(
          !(await hits(theirs.id)).includes(theirs.id),
          "the employee found a colleague's order"
        )
      },
      'employee'
    )
    await as(
      owner,
      async () => {
        assert.ok((await hits(theirs.id)).includes(theirs.id), 'the owner cannot find an order')
      },
      'owner'
    )
  }, OPTIONS)
})

test('the spot-locks list shows an employee only locks on their orders; an owner, all', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, owner, mine, theirs } = await world(c)
    for (const order of [mine, theirs]) {
      await c.query(
        `INSERT INTO orders.spot_locks (order_id, metal_id, action, bid, ask)
         SELECT $1, metal_id, 'lock', 1, 2 FROM orders.spots WHERE order_id = $1 LIMIT 1`,
        [order.id]
      )
    }
    const numberOf = async (id: string) =>
      (
        await c.query<{ number: string }>(`SELECT number::text FROM orders.orders WHERE id = $1`, [
          id,
        ])
      ).rows[0]!.number
    const found = async (id: string) =>
      (
        (
          await request(app)
            .get('/api/spots/locks')
            .query({ status: 'all', q: `PO-${await numberOf(id)}` })
        ).body as { items: { order_id: string }[] }
      ).items.map((l) => l.order_id)
    await as(
      me,
      async () => {
        assert.ok(
          (await found(mine.id)).includes(mine.id),
          'the employee lost a lock on their order'
        )
        assert.ok(
          !(await found(theirs.id)).includes(theirs.id),
          "the employee saw a colleague's lock"
        )
      },
      'employee'
    )
    await as(
      owner,
      async () => {
        assert.ok((await found(theirs.id)).includes(theirs.id), 'the owner is missing a lock')
      },
      'owner'
    )
  }, OPTIONS)
})

// Decision D2 (roles-2 round): an employee may name themself as the assignee
// when an order is created (admin-create-drawer.test.ts) and nobody else; the
// assignee of an order that exists is changed by an owner only.
test('an employee cannot reassign an order that exists, not even to themself', async () => {
  await inPinnedTransaction(async (c) => {
    const { me, other, mine } = await world(c)
    await as(
      me,
      async () => {
        for (const assigned_to_id of [me.id, other.id, null]) {
          const res = await request(app).patch(`/api/orders/${mine.id}`).send({ assigned_to_id })
          assert.equal(res.status, 403, `naming ${assigned_to_id} answered ${res.status}`)
        }
        const notes = await request(app).patch(`/api/orders/${mine.id}`).send({ notes: 'called' })
        assert.equal(notes.status, 200, `a write naming no assignee answered ${notes.status}`)
      },
      'employee'
    )
    const { rows } = await c.query<{ assigned_to_id: string | null }>(
      `SELECT assigned_to_id FROM orders.orders WHERE id = $1`,
      [mine.id]
    )
    assert.equal(rows[0]?.assigned_to_id, me.id, 'a refused patch moved the order')
  }, OPTIONS)
})

async function aReadySaleCheckout(
  c: PoolClient,
  buyer: { id: string; name: string | null; email: string | null }
): Promise<string> {
  const address = await anAddress(c, buyer)
  const product = await aProduct(c, { metal_id: 'Gold', content: 0.001, ask_premium: 1 })
  const basket = await as(buyer, () =>
    request(app)
      .put('/api/checkout/lots')
      .query({ direction: 'sale' })
      .send({ lots: [{ bullion_id: product.id, quantity: 1 }] })
  )
  assert.equal(basket.status, 200, basket.text)
  const carrier_service_id = await saleServiceId(c)
  const payment_method_id = await paymentMethodId(c, 'CARD', 'sale')
  const patched = await as(buyer, () =>
    request(app).patch('/api/checkout').send({
      direction: 'sale',
      recipient_address_id: address.id,
      payment_method_id,
    })
  )
  assert.equal(patched.status, 200, patched.text)
  await aHandover(c, patched.body.id, {
    direction: 'sale',
    method: 'DROPSHIP',
    choices: { shipment: { carrier_service_id } },
  })
  return patched.body.id as string
}

// POST /api/orders lets staff place a customer's checkout. Whatever the route
// does with a customer nobody has been assigned (refuses it, or places it for
// the employee), it never leaves the order they placed with no assignee.
test('an order an employee places from a checkout is never left unassigned', async () => {
  await inPinnedTransaction(
    async (c) => {
      const me = await anEmployee(c)
      const buyer = await aUser(c, { funds: 1_000_000 })
      const checkout_id = await aReadySaleCheckout(c, buyer)
      const placed = await as(
        me,
        () => request(app).post('/api/orders').send({ checkout_id }),
        'employee'
      )
      assert.ok([201, 403].includes(placed.status), `answered ${placed.status}: ${placed.text}`)
      const { rows } = await c.query<{ assigned_to_id: string | null }>(
        `SELECT assigned_to_id FROM orders.orders WHERE user_id = $1`,
        [buyer.id]
      )
      assert.ok(
        rows.every((row) => row.assigned_to_id !== null),
        'the employee placed an order that nobody is assigned'
      )
      if (placed.status === 201) assert.equal(placed.body.order.assigned_to_id, me.id)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})

test('an order an employee places from the checkout of their own customer is assigned to them', async () => {
  await inPinnedTransaction(
    async (c) => {
      const me = await anEmployee(c)
      const buyer = await aUser(c, { funds: 1_000_000 })
      await assignTo(c, 'auth.users', buyer.id, me.id)
      const checkout_id = await aReadySaleCheckout(c, buyer)
      const placed = await as(
        me,
        () => request(app).post('/api/orders').send({ checkout_id }),
        'employee'
      )
      assert.equal(placed.status, 201, placed.text)
      assert.equal(placed.body.order.assigned_to_id, me.id)
    },
    { actor: TEST_ACTOR.id, lock: [LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS] }
  )
})
