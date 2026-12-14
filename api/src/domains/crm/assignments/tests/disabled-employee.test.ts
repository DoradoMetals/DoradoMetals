import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { auth } from '#accounts/auth/client.ts'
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
import type { BuiltUser } from '#shared/testing/builders/index.ts'
import { anEmployee, assignTo } from '#shared/testing/roles.ts'
import * as images from '#db/media/images/repo.ts'
import * as lotImages from '#db/inventory/lot-images/repo.ts'

// Ruling 155: an owner can disable an employee, and a disabled employee keeps
// their customer reach and loses the staff one - on EVERY route, not only the
// ones that ask for the employee level. These tests do not mock the session
// layer: the cookie still says "employee", as it does for up to five minutes
// after an owner disables someone, and the API's own fresh read decides.

const { default: app } = await import('#app')

afterAll(async () => {
  await pool.end()
})

const LOCK = [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS]

const aSession = async (c: PoolClient, user_id: string): Promise<string> =>
  (
    await c.query<{ id: string }>(
      `INSERT INTO auth.sessions ("userId", token, "expiresAt")
       VALUES ($1, gen_random_uuid()::text, now() + interval '7 days')
       RETURNING id`,
      [user_id]
    )
  ).rows[0]!.id

// Runs fn as a request carrying a session cookie for `user`, with the role
// the cookie says. Only the cookie layer is replaced.
async function signedAs<T>(
  c: PoolClient,
  user: BuiltUser,
  cookie_role: string,
  fn: () => Promise<T>
): Promise<T> {
  const session_id = await aSession(c, user.id)
  const real = auth.api.getSession
  ;(auth.api as Record<string, unknown>).getSession = async () => ({
    user: { id: user.id, role: cookie_role, email: user.email, name: user.name },
    session: { id: session_id, userId: user.id },
  })
  try {
    return await fn()
  } finally {
    ;(auth.api as Record<string, unknown>).getSession = real
  }
}

const setEnabled = (c: PoolClient, user_id: string, enabled: boolean) =>
  c.query(
    `INSERT INTO auth.employees (user_id, enabled) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled`,
    [user_id, enabled]
  )

// A disabled employee, one customer assigned to them, and a purchase order of
// that customer assigned to them.
async function world(c: PoolClient) {
  const me = await anEmployee(c)
  await setEnabled(c, me.id, false)
  const customer = await aUser(c, { funds: 1_000_000 })
  await assignTo(c, 'auth.users', customer.id, me.id)
  const order = await anOrder(c, customer, { direction: 'purchase' }).withLots(1)
  await assignTo(c, 'orders.orders', order.id, me.id)
  return { me, customer, order }
}

const asMe = <T>(c: PoolClient, me: BuiltUser, fn: () => Promise<T>) =>
  signedAs(c, me, 'employee', fn)

test("a disabled employee reading an order assigned to them gets the customer's answer for a stranger's order; enabled again, the staff view", async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, order } = await world(c)
      await asMe(c, me, async () => {
        const disabled = await request(app).get(`/api/orders/${order.id}`)
        assert.ok(
          [403, 404].includes(disabled.status),
          `a disabled employee answered ${disabled.status}`
        )
        assert.equal(
          disabled.body.order,
          undefined,
          'a disabled employee was served the staff view'
        )
      })
      await setEnabled(c, me.id, true)
      await asMe(c, me, async () => {
        const enabled = await request(app).get(`/api/orders/${order.id}`)
        assert.equal(enabled.status, 200, enabled.text)
      })
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

async function aReadySaleCheckout(c: PoolClient, buyer: BuiltUser): Promise<string> {
  const address = await anAddress(c, buyer)
  const product = await aProduct(c, { metal_id: 'Gold', content: 0.001, ask_premium: 1 })
  const basket = await signedAs(c, buyer, 'user', () =>
    request(app)
      .put('/api/checkout/lots')
      .query({ direction: 'sale' })
      .send({ lots: [{ bullion_id: product.id, quantity: 1 }] })
  )
  assert.equal(basket.status, 200, basket.text)
  const carrier_service_id = await saleServiceId(c)
  const payment_method_id = await paymentMethodId(c, 'CARD', 'sale')
  const patched = await signedAs(c, buyer, 'user', () =>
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

test('a disabled employee does not place the checkout of a customer assigned to them; enabled again, they do', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, customer } = await world(c)
      const another = await aUser(c, { funds: 1_000_000 })
      await assignTo(c, 'auth.users', another.id, me.id)
      const refusedCheckout = await aReadySaleCheckout(c, customer)
      const allowedCheckout = await aReadySaleCheckout(c, another)
      const placed = async () =>
        (
          await c.query(`SELECT 1 FROM orders.orders WHERE user_id = $1 AND direction = 'sale'`, [
            customer.id,
          ])
        ).rows.length
      await asMe(c, me, async () => {
        const disabled = await request(app)
          .post('/api/orders')
          .send({ checkout_id: refusedCheckout })
        assert.equal(disabled.status, 403, `a disabled employee answered ${disabled.status}`)
      })
      assert.equal(await placed(), 0, 'a disabled employee placed an order')
      await setEnabled(c, me.id, true)
      await asMe(c, me, async () => {
        const enabled = await request(app)
          .post('/api/orders')
          .send({ checkout_id: allowedCheckout })
        assert.equal(enabled.status, 201, enabled.text)
      })
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test("a disabled employee does not read the url of another user's image; enabled again, they read one on a lot of their order", async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, customer, order } = await world(c)
      const image = await images.create(
        {
          user_id: customer.id,
          bucket: 'test-bucket',
          path: `${customer.id}/`,
          filename: 'customer-photo.jpg',
          mime_type: 'image/jpeg',
        },
        c
      )
      await lotImages.create(order.lots[0]!.lot_id, image.id, c)
      await asMe(c, me, async () => {
        const disabled = await request(app).get(`/api/images/${image.id}/url`)
        assert.ok(
          [403, 404].includes(disabled.status),
          `a disabled employee answered ${disabled.status}`
        )
        assert.ok(
          !JSON.stringify(disabled.body).includes('customer-photo'),
          'the answer carries a url'
        )
      })
      await setEnabled(c, me.id, true)
      await asMe(c, me, async () => {
        const enabled = await request(app).get(`/api/images/${image.id}/url`)
        assert.equal(enabled.status, 200, enabled.text)
      })
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

test('a disabled employee does not create a fulfillment for an order assigned to them; enabled again, they do', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me, order } = await world(c)
      const count = async () =>
        (
          await c.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM fulfillments.fulfillments WHERE order_id = $1`,
            [order.id]
          )
        ).rows[0]!.n
      await asMe(c, me, async () => {
        const disabled = await request(app).post('/api/fulfillments').send({ order_id: order.id })
        assert.equal(disabled.status, 403, `a disabled employee answered ${disabled.status}`)
      })
      assert.equal(await count(), 0, 'a disabled employee created a fulfillment')
      await setEnabled(c, me.id, true)
      await asMe(c, me, async () => {
        const enabled = await request(app).post('/api/fulfillments').send({ order_id: order.id })
        assert.equal(enabled.status, 200, enabled.text)
      })
      assert.equal(await count(), 1)
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})

// Round 4, rule 8: the session read (freshness.sql) is the one place a
// disabled employee loses the staff role. Nothing here replaces the session
// layer, so it proves the refusal comes from that read alone, on routes that
// name no subject and so have no assignment guard to lean on.
test('a disabled employee is refused by a staff route that names no subject; enabled again, they are served', async () => {
  await inPinnedTransaction(
    async (c) => {
      const { me } = await world(c)
      await asMe(c, me, async () => {
        for (const url of ['/api/orders/sorts', '/api/employees']) {
          const disabled = await request(app).get(url)
          assert.equal(
            disabled.status,
            403,
            `a disabled employee answered ${disabled.status} on ${url}`
          )
        }
      })
      await setEnabled(c, me.id, true)
      await asMe(c, me, async () => {
        for (const url of ['/api/orders/sorts', '/api/employees']) {
          const enabled = await request(app).get(url)
          assert.equal(
            enabled.status,
            200,
            `an enabled employee answered ${enabled.status} on ${url}`
          )
        }
      })
    },
    { actor: TEST_ACTOR.id, lock: LOCK }
  )
})
