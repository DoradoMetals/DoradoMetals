import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aUser, anUnknownId, refinerId } from '#shared/testing/builders/index.ts'
import { aRefinerOrder, anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'
import {
  END,
  START,
  aDraftOf,
  aLocationId,
  aPlacedOf,
  anEmployeeRowId,
  storedChoices,
} from '#shared/testing/fulfillment-choices.ts'
import * as fulfillmentService from '#logistics/fulfillments/service.ts'

// Staff change any fulfillment they hold, draft or placed.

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

const patch = (id: string, body: object) => request(app).patch(`/api/fulfillments/${id}`).send(body)

const SHIPMENT_STAFF = { insured: true, additional_coverage: 250, bill_return_to_customer: true }

const field = (row: unknown, key: string): unknown => (row as Record<string, unknown> | null)?.[key]

const stored = (row: unknown, body: Record<string, unknown>) => {
  for (const [key, value] of Object.entries(body)) {
    assert.equal(field(row, key), value, `${key} was not stored`)
  }
}

const refusedAsNotAssigned = (res: { status: number; text: string; body: unknown }) => {
  assert.equal(res.status, 403, res.text)
  assert.match(JSON.stringify(res.body), /not assigned to you/)
}

test('an owner changes every shipment staff key on the fulfillment of a placed order', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const owner = await anOwner(c)
    const { fulfillment_id } = await aPlacedOf(c, customer, 'SHIPMENT')

    const res = await as(owner, () => patch(fulfillment_id, { shipment: SHIPMENT_STAFF }), 'owner')

    assert.equal(res.status, 200, res.text)
    stored((await storedChoices(c, fulfillment_id)).shipment, SHIPMENT_STAFF)
  })
})

test('an owner changes every shipment staff key on a draft', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const owner = await anOwner(c)
    const { fulfillment_id } = await aDraftOf(c, customer, 'SHIPMENT')

    const res = await as(owner, () => patch(fulfillment_id, { shipment: SHIPMENT_STAFF }), 'owner')

    assert.equal(res.status, 200, res.text)
    stored((await storedChoices(c, fulfillment_id)).shipment, SHIPMENT_STAFF)
  })
})

test('an owner changes the pickup staff keys on the fulfillment of a placed order', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const owner = await anOwner(c)
    const { fulfillment_id } = await aPlacedOf(c, customer, 'PICKUP')
    const body = {
      location_id: await aLocationId(c),
      assigned_employee_id: await anEmployeeRowId(c),
    }

    const res = await as(owner, () => patch(fulfillment_id, { pickup: body }), 'owner')

    assert.equal(res.status, 200, res.text)
    stored((await storedChoices(c, fulfillment_id)).pickup, body)
  })
})

test('an owner changes the direct staff key on the fulfillment of a placed order', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const owner = await anOwner(c)
    const { fulfillment_id } = await aPlacedOf(c, customer, 'DIRECT')
    const body = { assigned_employee_id: await anEmployeeRowId(c) }

    const res = await as(owner, () => patch(fulfillment_id, { direct: body }), 'owner')

    assert.equal(res.status, 200, res.text)
    stored((await storedChoices(c, fulfillment_id)).direct, body)
  })
})

test("an owner changes every key of a refining order's drop-off", async () => {
  await inWorld(async (c) => {
    const owner = await anOwner(c)
    const refining = await aRefinerOrder(c, null)
    const made = await fulfillmentService.createForRefiningOrder(refining.id, null, c)
    const body = {
      refiner_id: await refinerId(c),
      location_id: await aLocationId(c),
      driver_employee_id: await anEmployeeRowId(c),
      start_time: START,
      end_time: END,
    }

    const res = await as(owner, () => patch(made.fulfillment.id, { dropoff: body }), 'owner')

    assert.equal(res.status, 200, res.text)
    const row = (await storedChoices(c, made.fulfillment.id)).dropoff
    for (const key of ['refiner_id', 'location_id', 'driver_employee_id'] as const) {
      assert.equal(field(row, key), body[key], `${key} was not stored`)
    }
    for (const key of ['start_time', 'end_time'] as const) {
      assert.equal(new Date(field(row, key) as string).toISOString(), body[key])
    }
  })
})

test('an owner naming an unknown fulfillment is answered not found', async () => {
  await inWorld(async (c) => {
    const owner = await anOwner(c)
    const res = await as(
      owner,
      () => patch(anUnknownId(), { shipment: { package_id: null } }),
      'owner'
    )
    assert.equal(res.status, 404, res.text)
  })
})

test('an employee changes the shipment staff keys of an order assigned to them', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const employee = await anEmployee(c)
    const { fulfillment_id, order } = await aPlacedOf(c, customer, 'SHIPMENT')
    await assignTo(c, 'orders.orders', order.id, employee.id)

    const res = await as(
      employee,
      () => patch(fulfillment_id, { shipment: SHIPMENT_STAFF }),
      'employee'
    )

    assert.equal(res.status, 200, res.text)
    stored((await storedChoices(c, fulfillment_id)).shipment, SHIPMENT_STAFF)
  })
})

test('an employee is not assigned the order of a placed fulfillment and changes nothing', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const employee = await anEmployee(c)
    const colleague = await anEmployee(c)
    const held = await aPlacedOf(c, customer, 'SHIPMENT')
    await assignTo(c, 'orders.orders', held.order.id, colleague.id)
    const before = await storedChoices(c, held.fulfillment_id)

    const res = await as(
      employee,
      () => patch(held.fulfillment_id, { shipment: SHIPMENT_STAFF }),
      'employee'
    )

    refusedAsNotAssigned(res)
    assert.deepEqual(await storedChoices(c, held.fulfillment_id), before)
  })
})

test('an employee is not assigned an order that has no assignee and changes nothing', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const employee = await anEmployee(c)
    const { fulfillment_id } = await aPlacedOf(c, customer, 'SHIPMENT')
    const before = await storedChoices(c, fulfillment_id)

    const res = await as(
      employee,
      () => patch(fulfillment_id, { shipment: SHIPMENT_STAFF }),
      'employee'
    )

    refusedAsNotAssigned(res)
    assert.deepEqual(await storedChoices(c, fulfillment_id), before)
  })
})

test('an employee changes the shipment staff keys of a draft of a customer assigned to them', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const employee = await anEmployee(c)
    await assignTo(c, 'auth.users', customer.id, employee.id)
    const { fulfillment_id } = await aDraftOf(c, customer, 'SHIPMENT')

    const res = await as(
      employee,
      () => patch(fulfillment_id, { shipment: SHIPMENT_STAFF }),
      'employee'
    )

    assert.equal(res.status, 200, res.text)
    stored((await storedChoices(c, fulfillment_id)).shipment, SHIPMENT_STAFF)
  })
})

test('an employee is not assigned the customer of a draft and changes nothing', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const employee = await anEmployee(c)
    const colleague = await anEmployee(c)
    await assignTo(c, 'auth.users', customer.id, colleague.id)
    const { fulfillment_id } = await aDraftOf(c, customer, 'SHIPMENT')
    const before = await storedChoices(c, fulfillment_id)

    const res = await as(
      employee,
      () => patch(fulfillment_id, { shipment: SHIPMENT_STAFF }),
      'employee'
    )

    refusedAsNotAssigned(res)
    assert.deepEqual(await storedChoices(c, fulfillment_id), before)
  })
})

test("an employee changes the drop-off of a refining order assigned to them, and not of another's", async () => {
  await inWorld(async (c) => {
    const employee = await anEmployee(c)
    const colleague = await anEmployee(c)
    const mine = await fulfillmentService.createForRefiningOrder(
      (await aRefinerOrder(c, employee.id)).id,
      null,
      c
    )
    const theirs = await fulfillmentService.createForRefiningOrder(
      (await aRefinerOrder(c, colleague.id)).id,
      null,
      c
    )
    const before = await storedChoices(c, theirs.fulfillment.id)
    const body = { dropoff: { refiner_id: await refinerId(c), start_time: START } }

    const taken = await as(employee, () => patch(mine.fulfillment.id, body), 'employee')
    assert.equal(taken.status, 200, taken.text)
    assert.equal(
      field((await storedChoices(c, mine.fulfillment.id)).dropoff, 'refiner_id'),
      body.dropoff.refiner_id
    )

    const refused = await as(employee, () => patch(theirs.fulfillment.id, body), 'employee')
    refusedAsNotAssigned(refused)
    assert.deepEqual(await storedChoices(c, theirs.fulfillment.id), before)
  })
})
