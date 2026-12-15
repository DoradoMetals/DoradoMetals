import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { fulfillmentMethodId } from '#shared/testing/builders/index.ts'
import { anOwner } from '#shared/testing/roles.ts'
import { aCustomerBody, storedChoices } from '#shared/testing/fulfillment-choices.ts'
import {
  READS_CHECKOUT,
  aPlaceablePurchase,
  assertLocksNoCheckout,
  assertNoCheckoutLock,
  assertWriteLockedFirst,
  besideTheLock,
  recorded,
} from '#shared/testing/draft-lock.ts'
import * as checkouts from '#db/checkout/checkouts/repo.ts'
import * as fulfillments from '#db/fulfillments/repo.ts'

// A write to a draft fulfillment takes the checkout lock first; a placed fulfillment is no draft.

const FEATURES = path.join(import.meta.dirname, '..', '..', '..', '..')

await mockSessions()
const { default: app } = await import('#app')
const place = await import('#orders/place.ts')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS],
  })

const NO_WORLD: typeof place.LIVE = {
  buyLabel: async () => {},
  authorize: async () => {},
  confirm: async () => {},
}

const patch = (id: string, body: object) => request(app).patch(`/api/fulfillments/${id}`).send(body)

const READS_IN_TRANSACTION = (sql: string, { inTransaction }: { inTransaction: boolean }) =>
  inTransaction && READS_CHECKOUT(sql)

type Stored = Awaited<ReturnType<typeof storedChoices>>

test('POST /api/fulfillments with a checkout_id sends BEGIN, then the checkout FOR UPDATE, then every statement on that connection', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const method_id = await fulfillmentMethodId(c, 'PICKUP', 'purchase')
    const { log, via, stop } = recorded()
    const res = await as(draft.person, () =>
      request(app).post('/api/fulfillments').send({ checkout_id: draft.checkout_id, method_id })
    ).finally(stop)
    assert.equal(res.status, 200, res.text)
    assertWriteLockedFirst(log, via, 'POST /api/fulfillments')
  })
})

test('a customer PATCH /api/fulfillments/:id on a draft sends BEGIN, then the checkout FOR UPDATE, then every statement on that connection', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const body = await aCustomerBody(c, draft.person, 'SHIPMENT')
    const { log, via, stop } = recorded()
    const res = await as(draft.person, () => patch(draft.fulfillment_id, body)).finally(stop)
    assert.equal(res.status, 200, res.text)
    assertWriteLockedFirst(log, via, 'PATCH /api/fulfillments/:id', { guard: true })
  })
})

test('a staff PATCH /api/fulfillments/:id on a draft a checkout holds takes the checkout FOR UPDATE first', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const owner = await anOwner(c)
    const { log, via, stop } = recorded()
    const res = await as(
      owner,
      () => patch(draft.fulfillment_id, { shipment: { insured: true } }),
      'owner'
    ).finally(stop)
    assert.equal(res.status, 200, res.text)
    assertWriteLockedFirst(log, via, 'a staff PATCH /api/fulfillments/:id', { guard: true })
  })
})

for (const category of ['SHIPMENT', 'PICKUP', 'DIRECT'] as const) {
  test(`a customer PATCH of a ${category} draft that takes the lock just after the placement committed is refused with 403, and the fulfillment of the order is unchanged`, async () => {
    await inWorld(async (c) => {
      const draft = await aPlaceablePurchase(c, category)
      const body = await aCustomerBody(c, draft.person, category)
      let placed: Stored | undefined
      const hook = besideTheLock(READS_IN_TRANSACTION, async () => {
        await place.place(draft.checkout_id, NO_WORLD)
        placed = await storedChoices(c, draft.fulfillment_id)
      })
      const res = await as(draft.person, () => patch(draft.fulfillment_id, body)).finally(hook.stop)
      assert.ok(hook.ran(), 'the placement never ran')
      assert.ok(placed?.fulfillment?.order_id, 'the placement did not take the fulfillment')
      assert.equal(res.status, 403, res.text)
      assert.deepEqual(await storedChoices(c, draft.fulfillment_id), placed)
    })
  })
}

test('POST /api/fulfillments with the checkout_id just after the placement committed opens a new draft and leaves the fulfillment of the order as it is', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    const method_id = await fulfillmentMethodId(c, 'PICKUP', 'purchase')
    let placed: Stored | undefined
    const hook = besideTheLock(READS_IN_TRANSACTION, async () => {
      await place.place(draft.checkout_id, NO_WORLD)
      placed = await storedChoices(c, draft.fulfillment_id)
    })
    const res = await as(draft.person, () =>
      request(app).post('/api/fulfillments').send({ checkout_id: draft.checkout_id, method_id })
    ).finally(hook.stop)
    assert.ok(hook.ran(), 'the placement never ran')
    assert.ok(placed?.fulfillment?.order_id, 'the placement did not take the fulfillment')
    assert.equal(res.status, 200, res.text)
    assert.deepEqual(await storedChoices(c, draft.fulfillment_id), placed)
    const row = await checkouts.getOne(draft.checkout_id, c)
    assert.ok(row?.fulfillment_id, 'the checkout holds no draft')
    assert.notEqual(
      row.fulfillment_id,
      draft.fulfillment_id,
      'the checkout holds the placed fulfillment'
    )
    const fresh = await fulfillments.getOne(row.fulfillment_id, c)
    assert.equal(fresh?.order_id, null, 'the new draft belongs to an order')
    assert.equal(fresh?.method_id, method_id)
  })
})

test('a staff PATCH on the fulfillment of a placed order writes the row and takes no checkout lock', async () => {
  await inWorld(async (c) => {
    const draft = await aPlaceablePurchase(c, 'SHIPMENT')
    await place.place(draft.checkout_id, NO_WORLD)
    const owner = await anOwner(c)
    const body = await aCustomerBody(c, draft.person, 'SHIPMENT')
    const recording = recorded()
    const res = await as(owner, () => patch(draft.fulfillment_id, body), 'owner').finally(
      recording.stop
    )
    assert.equal(res.status, 200, res.text)
    const { shipment } = await storedChoices(c, draft.fulfillment_id)
    for (const [key, value] of Object.entries(body.shipment!)) {
      assert.equal(
        (shipment as Record<string, unknown> | null)?.[key],
        value,
        `${key} was not stored`
      )
    }
    await assertNoCheckoutLock(c, recording, draft.fulfillment_id, 'the staff PATCH')
  })
})

type StaffRoute = [string, (c: PoolClient, fulfillment_id: string) => Promise<object>]

const STAFF_ROUTES: StaffRoute[] = [
  [
    'set_method',
    async (c, fulfillment_id) => ({
      fulfillment_id,
      method_id: await fulfillmentMethodId(c, 'CARRIER PICKUP', 'purchase'),
    }),
  ],
  ['set_status', async (_c, fulfillment_id) => ({ fulfillment_id, status: 'SCHEDULED' })],
  ['cancel_schedule', async (_c, fulfillment_id) => ({ fulfillment_id })],
]

for (const [route, bodyFor] of STAFF_ROUTES) {
  test(`a staff POST /api/fulfillments/${route} on a draft a checkout holds sends BEGIN, then the checkout FOR UPDATE, then every statement on that connection`, async () => {
    await inWorld(async (c) => {
      const draft = await aPlaceablePurchase(c, 'SHIPMENT')
      const owner = await anOwner(c)
      const body = await bodyFor(c, draft.fulfillment_id)
      const { log, via, stop } = recorded()
      const res = await as(
        owner,
        () => request(app).post(`/api/fulfillments/${route}`).send(body),
        'owner'
      ).finally(stop)
      assert.equal(res.status, 200, res.text)
      assertWriteLockedFirst(log, via, `POST /api/fulfillments/${route}`)
    })
  })

  test(`a staff POST /api/fulfillments/${route} on the fulfillment of a placed order takes no checkout lock`, async () => {
    await inWorld(async (c) => {
      const draft = await aPlaceablePurchase(c, 'SHIPMENT')
      await place.place(draft.checkout_id, NO_WORLD)
      const owner = await anOwner(c)
      const body = await bodyFor(c, draft.fulfillment_id)
      const recording = recorded()
      const res = await as(
        owner,
        () => request(app).post(`/api/fulfillments/${route}`).send(body),
        'owner'
      ).finally(recording.stop)
      assert.equal(res.status, 200, res.text)
      await assertNoCheckoutLock(c, recording, draft.fulfillment_id, `POST ${route}`)
    })
  })
}

test('the check of a placed fulfillment refuses a checkout lock reached through a join, and a lookup by the fulfillment that returned a row', () => {
  const fulfillment_id = '00000000-0000-4000-8000-0000000f0f01'
  const lookup = fs.readFileSync(
    path.join(FEATURES, 'db', 'checkout', 'checkouts', 'sql', 'lock_by_fulfillment.sql'),
    'utf8'
  )
  const joined = `SELECT c.id FROM checkout.checkouts c
    JOIN fulfillments.fulfillments f ON f.id = c.fulfillment_id
   WHERE f.id = $1 FOR UPDATE OF c`
  assert.doesNotThrow(() =>
    assertLocksNoCheckout([lookup], [[fulfillment_id]], [0], fulfillment_id, 'set_status')
  )
  assert.throws(
    () => assertLocksNoCheckout([joined], [[fulfillment_id]], [0], fulfillment_id, 'set_status'),
    /set_status locked a checkout row/
  )
  const shared = `SELECT c.id FROM checkout.checkouts c
    JOIN fulfillments.fulfillments f ON f.id = c.fulfillment_id
   WHERE f.id = $1 FOR NO KEY UPDATE OF c`
  assert.throws(
    () => assertLocksNoCheckout([shared], [[fulfillment_id]], [0], fulfillment_id, 'set_status'),
    /set_status locked a checkout row/
  )
  assert.throws(
    () => assertLocksNoCheckout([lookup], [[fulfillment_id]], [1], fulfillment_id, 'set_status'),
    /set_status locked a checkout row/
  )
})
