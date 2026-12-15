import { test, afterAll, beforeEach } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import {
  aProduct,
  aUser,
  anAddress,
  carrierServiceId,
  fulfillmentMethodId,
  packageId,
  paymentMethodId,
  saleServiceId,
} from '#shared/testing/builders/index.ts'
import { anEmployee } from '#shared/testing/roles.ts'
import {
  START,
  aLocationId,
  anEmployeeRowId,
  storedChoices,
} from '#shared/testing/fulfillment-choices.ts'
import { closeBrowser } from '#documents/pdfs/render/puppeteer.ts'
import * as moovFake from '#providers/moov/fake.ts'
import * as plaidFake from '#providers/plaid/fake.ts'
import * as banks from '#transactions/banks/service.ts'
import * as fulfillments from '#db/fulfillments/repo.ts'
import { AdminOrderCreate } from '@dorado/contracts'

process.env.MOOV_ACCOUNT_ID = 'acct_platform'

// A staff placement stores the choices it names, except what placement stamps.

await mockSessions()
const { default: app } = await import('#app')
const place = await import('#orders/place.ts')

beforeEach(() => {
  moovFake.reset()
  plaidFake.reset()
})

afterAll(async () => {
  restoreSessions()
  await closeBrowser()
  await pool.end()
})

const admin = { ...TEST_ACTOR, role: 'owner' }
const inOrders = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS, LOCKS.FULFILLMENTS],
  })

const field = (row: unknown, key: string): unknown => (row as Record<string, unknown> | null)?.[key]

async function payoutFor(user_id: string) {
  const link = await banks.linkFromPlaid(user_id, {
    public_token: 'public-sandbox-choices',
    account_id: 'plaid-acct-choices',
    rail: 'ACH',
  })
  return { method: 'ACH', bank_link_id: link.id }
}

async function storedFor(c: PoolClient, order_id: string) {
  const row = await fulfillments.getByOrder(order_id, c)
  assert.ok(row, 'the order holds no fulfillment')
  return await storedChoices(c, row.id)
}

test('a placed sale stores the shipment staff keys of its body', async () => {
  await inOrders(async (c) => {
    const customer = await aUser(c, { funds: 1_000_000 })
    const address = await anAddress(c, customer)
    const product = await aProduct(c, { metal_id: 'Gold', content: 0.001, ask_premium: 1 })
    const staff = { insured: true, additional_coverage: 250, bill_return_to_customer: true }
    const method_id = await fulfillmentMethodId(c, 'DROPSHIP', 'sale')
    const carrier_service_id = await saleServiceId(c)
    const payment_method_id = await paymentMethodId(c, 'CREDIT', 'sale')

    const placed = await as(admin, () =>
      request(app)
        .post('/api/orders/admin')
        .send({
          direction: 'sale',
          user_id: customer.id,
          lots: [{ bullion_id: product.id, quantity: 2 }],
          fulfillment: { method_id, choices: { shipment: { carrier_service_id, ...staff } } },
          payment_method_id,
          recipient_address_id: address.id,
        })
    )

    assert.equal(placed.status, 201, placed.text)
    const { shipment } = await storedFor(c, placed.body.order.id)
    for (const [key, value] of Object.entries(staff)) {
      assert.equal(field(shipment, key), value, `${key} was not stored`)
    }
  })
})

test('a placed pickup stores the pickup staff keys of its body', async () => {
  await inOrders(async (c) => {
    const customer = await aUser(c)
    const address = await anAddress(c, customer)
    const product = await aProduct(c, { metal_id: 'Gold' })
    const location_id = await aLocationId(c)
    const assigned_employee_id = await anEmployeeRowId(c)
    const method_id = await fulfillmentMethodId(c, 'PICKUP', 'purchase')
    const payout = await payoutFor(customer.id)

    const placed = await as(admin, () =>
      request(app)
        .post('/api/orders/admin')
        .send({
          direction: 'purchase',
          user_id: customer.id,
          lots: [{ bullion_id: product.id, quantity: 1 }],
          fulfillment: {
            method_id,
            choices: {
              pickup: {
                pickup_address_id: address.id,
                start_time: START,
                location_id,
                assigned_employee_id,
              },
            },
          },
          payout,
        })
    )

    assert.equal(placed.status, 201, placed.text)
    const { pickup } = await storedFor(c, placed.body.order.id)
    assert.equal(field(pickup, 'pickup_address_id'), address.id)
    assert.equal(field(pickup, 'location_id'), location_id)
    assert.equal(field(pickup, 'assigned_employee_id'), assigned_employee_id)
  })
})

test('a placed appointment stores the direct staff key of its body', async () => {
  await inOrders(async (c) => {
    const customer = await aUser(c)
    const product = await aProduct(c, { metal_id: 'Gold' })
    const location_id = await aLocationId(c)
    const assigned_employee_id = await anEmployeeRowId(c)
    const method_id = await fulfillmentMethodId(c, 'APPOINTMENT', 'purchase')
    const payout = await payoutFor(customer.id)

    const placed = await as(admin, () =>
      request(app)
        .post('/api/orders/admin')
        .send({
          direction: 'purchase',
          user_id: customer.id,
          lots: [{ bullion_id: product.id, quantity: 1 }],
          fulfillment: {
            method_id,
            choices: { direct: { location_id, start_time: START, assigned_employee_id } },
          },
          payout,
        })
    )

    assert.equal(placed.status, 201, placed.text)
    const { direct } = await storedFor(c, placed.body.order.id)
    assert.equal(field(direct, 'location_id'), location_id)
    assert.equal(field(direct, 'assigned_employee_id'), assigned_employee_id)
  })
})

test('an employee placing for their customer stores the pickup staff keys of the body', async () => {
  await inOrders(async (c) => {
    const employee = await anEmployee(c)
    const customer = await aUser(c)
    await c.query(`UPDATE auth.users SET assigned_to_id = $1 WHERE id = $2`, [
      employee.id,
      customer.id,
    ])
    const address = await anAddress(c, customer)
    const product = await aProduct(c, { metal_id: 'Gold' })
    const location_id = await aLocationId(c)
    const method_id = await fulfillmentMethodId(c, 'PICKUP', 'purchase')
    const payout = await payoutFor(customer.id)

    const placed = await as(
      employee,
      () =>
        request(app)
          .post('/api/orders/admin')
          .send({
            direction: 'purchase',
            user_id: customer.id,
            lots: [{ bullion_id: product.id, quantity: 1 }],
            fulfillment: {
              method_id,
              choices: {
                pickup: { pickup_address_id: address.id, start_time: START, location_id },
              },
            },
            payout,
          }),
      'employee'
    )

    assert.equal(placed.status, 201, placed.text)
    const { pickup } = await storedFor(c, placed.body.order.id)
    assert.equal(field(pickup, 'location_id'), location_id)
  })
})

test('a placed purchase shipment keeps the staff keys and takes the insurance placement stamps', async () => {
  await inOrders(async (c) => {
    const customer = await aUser(c)
    const address = await anAddress(c, customer)
    const product = await aProduct(c, { metal_id: 'Gold' })
    const world = { buyLabel: async () => {}, authorize: async () => {}, confirm: async () => {} }
    const body = AdminOrderCreate.parse({
      direction: 'purchase',
      user_id: customer.id,
      lots: [{ bullion_id: product.id, quantity: 2 }],
      fulfillment: {
        method_id: await fulfillmentMethodId(c, 'CARRIER DROPOFF', 'purchase'),
        choices: {
          shipment: {
            shipper_address_id: address.id,
            package_id: await packageId(c, 'Small Box'),
            carrier_service_id: await carrierServiceId(c, 'Express Saver'),
            insured: false,
            additional_coverage: 250,
            bill_return_to_customer: true,
          },
        },
      },
      payout: await payoutFor(customer.id),
    })

    const placed = await place.placeForAdmin(body, world)

    const { shipment } = await storedFor(c, placed.order.id)
    assert.equal(field(shipment, 'additional_coverage'), 250)
    assert.equal(field(shipment, 'bill_return_to_customer'), true)
    assert.equal(field(shipment, 'insured'), true, 'placement did not stamp the insurance')
    assert.ok(Number(field(shipment, 'declared_value')) > 0, 'placement stamped no declared value')
    assert.equal(field(shipment, 'pickup_type'), 'Store Dropoff')
  })
})
