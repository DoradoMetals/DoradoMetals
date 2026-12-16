import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import {
  aUser,
  aVisitor,
  anAddress,
  anUnknownId,
  carrierServiceId,
  onlyOffices,
  packageId,
  refinerId,
} from '#shared/testing/builders/index.ts'
import { aRefinerOrder } from '#shared/testing/roles.ts'
import {
  END,
  START,
  aCustomerBody,
  aDraftOf,
  aDropoffDraftOf,
  aLocationId,
  aPlacedOf,
  anEmployeeRowId,
  shapeOf,
  storedChoices,
  type Category,
} from '#shared/testing/fulfillment-choices.ts'
import * as fulfillmentService from '#logistics/fulfillments/service.ts'

// A customer or a visitor changes a draft their checkout holds, and nothing else.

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

type Who = 'customer' | 'visitor'
const WHO: Who[] = ['customer', 'visitor']
const personOf = (c: PoolClient, who: Who) => (who === 'visitor' ? aVisitor(c) : aUser(c))

type Value = (c: PoolClient) => Promise<unknown>

const SHIPMENT_STAFF: [string, Value][] = [
  ['insured', async () => true],
  ['additional_coverage', async () => 250],
  ['bill_return_to_customer', async () => true],
]
const PICKUP_STAFF: [string, Value][] = [
  ['location_id', aLocationId],
  ['assigned_employee_id', anEmployeeRowId],
]
const DIRECT_STAFF: [string, Value][] = [['assigned_employee_id', anEmployeeRowId]]
const DROPOFF_KEYS: [string, Value][] = [
  ['refiner_id', refinerId],
  ['location_id', aLocationId],
  ['driver_employee_id', anEmployeeRowId],
  ['start_time', async () => START],
  ['end_time', async () => END],
]

const field = (row: unknown, key: string): unknown => (row as Record<string, unknown> | null)?.[key]

for (const who of WHO) {
  test(`${who}: a draft shipment body with no staff key is stored`, async () => {
    await inWorld(async (c) => {
      const person = await personOf(c, who)
      const { fulfillment_id } = await aDraftOf(c, person, 'SHIPMENT')
      const body = await aCustomerBody(c, person, 'SHIPMENT')
      const before = await storedChoices(c, fulfillment_id)

      const res = await as(person, () => patch(fulfillment_id, body))

      assert.equal(res.status, 200, res.text)
      const after = await storedChoices(c, fulfillment_id)
      for (const [key, value] of Object.entries(body.shipment!)) {
        assert.equal(field(after.shipment, key), value, `${key} was not stored`)
      }
      for (const [key] of SHIPMENT_STAFF) {
        assert.equal(field(after.shipment, key), field(before.shipment, key), `${key} moved`)
      }
    })
  })

  test(`${who}: a draft pickup body with no staff key is stored`, async () => {
    await inWorld(async (c) => {
      const person = await personOf(c, who)
      const { fulfillment_id } = await aDraftOf(c, person, 'PICKUP')
      const body = await aCustomerBody(c, person, 'PICKUP')
      const before = await storedChoices(c, fulfillment_id)

      const res = await as(person, () => patch(fulfillment_id, body))

      assert.equal(res.status, 200, res.text)
      const after = await storedChoices(c, fulfillment_id)
      assert.equal(field(after.pickup, 'pickup_address_id'), body.pickup!.pickup_address_id)
      assert.equal(new Date(field(after.pickup, 'start_time') as string).toISOString(), START)
      for (const [key] of PICKUP_STAFF) {
        assert.equal(field(after.pickup, key), field(before.pickup, key), `${key} moved`)
      }
    })
  })

  test(`${who}: a sale draft direct body with no staff key is stored`, async () => {
    await inWorld(async (c) => {
      const person = await personOf(c, who)
      const [office] = await onlyOffices(c, 2)
      const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT', 'sale')
      const body = { direct: { location_id: office!.id, start_time: START } }
      const before = await storedChoices(c, fulfillment_id)

      const res = await as(person, () => patch(fulfillment_id, body))

      assert.equal(res.status, 200, res.text)
      const after = await storedChoices(c, fulfillment_id)
      assert.equal(field(after.direct, 'location_id'), office!.id)
      assert.equal(new Date(field(after.direct, 'start_time') as string).toISOString(), START)
      for (const [key] of DIRECT_STAFF) {
        assert.equal(field(after.direct, key), field(before.direct, key), `${key} moved`)
      }
    })
  })

  test(`${who}: a purchase draft direct body naming a location is refused with 403 and stores nothing`, async () => {
    await inWorld(async (c) => {
      const person = await personOf(c, who)
      const [office] = await onlyOffices(c, 2)
      const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT')
      const before = await storedChoices(c, fulfillment_id)
      assert.equal(field(before.direct, 'location_id'), null)

      const res = await as(person, () =>
        patch(fulfillment_id, { direct: { location_id: office!.id, start_time: START } })
      )

      assert.equal(res.status, 403, res.text)
      assert.deepEqual(await storedChoices(c, fulfillment_id), before)
    })
  })

  test(`${who}: a purchase draft direct body with a start time alone is stored`, async () => {
    await inWorld(async (c) => {
      const person = await personOf(c, who)
      await onlyOffices(c, 2)
      const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT')
      const body = await aCustomerBody(c, person, 'DIRECT')
      const before = await storedChoices(c, fulfillment_id)

      const res = await as(person, () => patch(fulfillment_id, body))

      assert.equal(res.status, 200, res.text)
      const after = await storedChoices(c, fulfillment_id)
      assert.equal(new Date(field(after.direct, 'start_time') as string).toISOString(), START)
      for (const key of ['location_id', 'assigned_employee_id']) {
        assert.equal(field(after.direct, key), field(before.direct, key), `${key} moved`)
      }
    })
  })
}

// Each staff key alone, in a body that is otherwise accepted.
function refusesKey(
  who: Who,
  category: Category,
  table: 'shipment' | 'pickup' | 'direct',
  key: string,
  value: Value,
  rest: (c: PoolClient) => Promise<Record<string, unknown>>
) {
  test(`${who}: a ${table} body naming ${key} is refused with 400 and stores nothing`, async () => {
    await inWorld(async (c) => {
      const person = await personOf(c, who)
      const { fulfillment_id } = await aDraftOf(c, person, category)
      const accepted = await rest(c)
      const sent = await value(c)
      const before = await storedChoices(c, fulfillment_id)
      assert.notDeepEqual(field(before[table], key), sent, `${key} already holds the sent value`)

      const refused = await as(person, () =>
        patch(fulfillment_id, { [table]: { ...accepted, [key]: sent } })
      )
      assert.equal(refused.status, 400, refused.text)
      assert.deepEqual(await storedChoices(c, fulfillment_id), before)

      const control = await as(person, () => patch(fulfillment_id, { [table]: accepted }))
      assert.equal(control.status, 200, control.text)
    })
  })
}

for (const who of WHO) {
  for (const [key, value] of SHIPMENT_STAFF) {
    refusesKey(who, 'SHIPMENT', 'shipment', key, value, async (c) => ({
      package_id: await packageId(c, 'Small Box'),
    }))
  }
  for (const [key, value] of PICKUP_STAFF) {
    refusesKey(who, 'PICKUP', 'pickup', key, value, async () => ({ start_time: START }))
  }
  for (const [key, value] of DIRECT_STAFF) {
    refusesKey(who, 'DIRECT', 'direct', key, value, async () => ({ start_time: START }))
  }
}

for (const who of WHO) {
  for (const [key, value] of DROPOFF_KEYS) {
    test(`${who}: a dropoff body naming ${key} is refused with 400 and stores nothing`, async () => {
      await inWorld(async (c) => {
        const person = await personOf(c, who)
        const { fulfillment_id } = await aDraftOf(c, person, 'SHIPMENT')
        const sent = await value(c)
        const before = await storedChoices(c, fulfillment_id)

        const refused = await as(person, () => patch(fulfillment_id, { dropoff: { [key]: sent } }))

        assert.equal(refused.status, 400, refused.text)
        const after = await storedChoices(c, fulfillment_id)
        assert.equal(after.dropoff, null, 'a drop-off row was written')
        assert.deepEqual(after, before)
      })
    })
  }
}

// A placed order's fulfillment is changed by staff, not by its customer.
for (const category of ['SHIPMENT', 'PICKUP', 'DIRECT'] as const) {
  test(`a customer changing the ${category} fulfillment of their own placed order is forbidden and nothing changes`, async () => {
    await inWorld(async (c) => {
      const person = await aUser(c)
      const { fulfillment_id } = await aPlacedOf(c, person, category)
      const body = await aCustomerBody(c, person, category)
      const before = await storedChoices(c, fulfillment_id)

      const res = await as(person, () => patch(fulfillment_id, body))

      assert.equal(res.status, 403, res.text)
      assert.deepEqual(await storedChoices(c, fulfillment_id), before)
    })
  })
}

test('a customer naming a staff key on the fulfillment of their own placed order is refused and nothing changes', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const { fulfillment_id } = await aPlacedOf(c, person, 'SHIPMENT')
    const before = await storedChoices(c, fulfillment_id)

    const res = await as(person, () => patch(fulfillment_id, { shipment: { insured: true } }))

    assert.ok([400, 403].includes(res.status), `answered ${res.status}: ${res.text}`)
    assert.deepEqual(await storedChoices(c, fulfillment_id), before)
  })
})

test('a customer reads the fulfillment of their own placed order', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const { fulfillment_id } = await aPlacedOf(c, person, 'SHIPMENT')

    const res = await as(person, () => request(app).get(`/api/fulfillments/${fulfillment_id}`))

    assert.equal(res.status, 200, res.text)
    assert.equal(res.body.fulfillment.id, fulfillment_id)
  })
})

test("a customer does not read another person's placed fulfillment", async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const stranger = await aUser(c)
    const { fulfillment_id } = await aPlacedOf(c, person, 'SHIPMENT')

    const res = await as(stranger, () => request(app).get(`/api/fulfillments/${fulfillment_id}`))

    assert.equal(res.status, 404, res.text)
  })
})

test("another person's draft, another person's placed order, a refining order's fulfillment and an unknown id answer alike", async () => {
  await inWorld(async (c) => {
    const caller = await aUser(c)
    const drafter = await aUser(c)
    const placer = await aUser(c)
    const draft = await aDraftOf(c, drafter, 'SHIPMENT')
    const placed = await aPlacedOf(c, placer, 'SHIPMENT')
    const refining = await aRefinerOrder(c, null)
    const supplied = await fulfillmentService.createForRefiningOrder(refining.id, null, c)
    const held = [draft.fulfillment_id, placed.fulfillment_id, supplied.fulfillment.id]
    const targets = [...held, anUnknownId()]
    const before = []
    for (const id of held) before.push(await storedChoices(c, id))

    const valid = { shipment: { package_id: await packageId(c, 'Small Box') } }
    const valids = []
    for (const id of targets) valids.push(await as(caller, () => patch(id, valid)))
    for (const res of valids) assert.equal(res.status, 404, res.text)
    for (const res of valids) assert.deepEqual(shapeOf(res.body), shapeOf(valids[0]!.body))

    const staff = { shipment: { insured: true } }
    const staffs = []
    for (const id of targets) staffs.push(await as(caller, () => patch(id, staff)))
    for (const res of staffs) assert.equal(res.status, staffs[0]!.status, res.text)
    for (const res of staffs) assert.deepEqual(shapeOf(res.body), shapeOf(staffs[0]!.body))

    const after = []
    for (const id of held) after.push(await storedChoices(c, id))
    assert.deepEqual(after, before)
  })
})

test("a customer cannot change another person's draft", async () => {
  await inWorld(async (c) => {
    const owner = await aUser(c)
    const stranger = await aUser(c)
    const { fulfillment_id } = await aDraftOf(c, owner, 'PICKUP')
    const before = await storedChoices(c, fulfillment_id)

    const res = await as(stranger, async () =>
      patch(fulfillment_id, await aCustomerBody(c, stranger, 'PICKUP'))
    )

    assert.equal(res.status, 404, res.text)
    assert.deepEqual(await storedChoices(c, fulfillment_id), before)
  })
})

test('a pickup draft takes an address of the customer and a start time, and refuses an address of another person', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const other = await aUser(c)
    const { fulfillment_id } = await aDraftOf(c, person, 'PICKUP')
    const mine = await anAddress(c, person)
    const theirs = await anAddress(c, other)
    const before = await storedChoices(c, fulfillment_id)

    const refused = await as(person, () =>
      patch(fulfillment_id, { pickup: { pickup_address_id: theirs.id, start_time: START } })
    )
    assert.equal(refused.status, 404, refused.text)
    assert.deepEqual(await storedChoices(c, fulfillment_id), before)

    const taken = await as(person, () =>
      patch(fulfillment_id, { pickup: { pickup_address_id: mine.id, start_time: START } })
    )
    assert.equal(taken.status, 200, taken.text)
    const after = await storedChoices(c, fulfillment_id)
    assert.equal(field(after.pickup, 'pickup_address_id'), mine.id)
    assert.equal(new Date(field(after.pickup, 'start_time') as string).toISOString(), START)
  })
})

test('a shipment draft refuses a shipper address of another person', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const other = await aUser(c)
    const { fulfillment_id } = await aDraftOf(c, person, 'SHIPMENT')
    const theirs = await anAddress(c, other)
    const service = await carrierServiceId(c, 'Express Saver')
    const before = await storedChoices(c, fulfillment_id)

    const res = await as(person, () =>
      patch(fulfillment_id, {
        shipment: { shipper_address_id: theirs.id, carrier_service_id: service },
      })
    )

    assert.equal(res.status, 404, res.text)
    assert.deepEqual(await storedChoices(c, fulfillment_id), before)
  })
})

test('a customer is refused the staff routes that write pickup and direct choices', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const pickup = await aDraftOf(c, person, 'PICKUP')
    const address = await anAddress(c, person, { default_shipping: false })
    const location_id = await aLocationId(c)
    const before = await storedChoices(c, pickup.fulfillment_id)

    const scheduled = await as(person, () =>
      request(app)
        .post('/api/fulfillments/schedule_pickup')
        .send({
          fulfillment_id: pickup.fulfillment_id,
          pickup: { pickup_address_id: address.id, location_id, start_time: START },
        })
    )
    assert.equal(scheduled.status, 403, scheduled.text)
    assert.deepEqual(await storedChoices(c, pickup.fulfillment_id), before)

    const other = await aUser(c)
    const direct = await aDraftOf(c, other, 'DIRECT')
    const directBefore = await storedChoices(c, direct.fulfillment_id)
    const booked = await as(other, () =>
      request(app)
        .post('/api/fulfillments/schedule_direct')
        .send({ fulfillment_id: direct.fulfillment_id, direct: { location_id, start_time: START } })
    )
    assert.equal(booked.status, 403, booked.text)
    assert.deepEqual(await storedChoices(c, direct.fulfillment_id), directBefore)
  })
})

test('a customer is refused the staff route that writes a shipment', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const { fulfillment_id } = await aDraftOf(c, person, 'SHIPMENT')
    const before = await storedChoices(c, fulfillment_id)

    const res = await as(person, () =>
      request(app).patch(`/api/shipments/${before.shipment!.id}`).send({ insured: true })
    )

    assert.equal(res.status, 403, res.text)
    assert.deepEqual(await storedChoices(c, fulfillment_id), before)
  })
})

const SECOND_KEYS: [string, (c: PoolClient) => Promise<Record<string, unknown>>][] = [
  ['dropoff', async (c) => ({ dropoff: { refiner_id: await refinerId(c) } })],
  ['insured', async () => ({ insured: true })],
]

for (const who of WHO) {
  for (const [name, second] of SECOND_KEYS) {
    test(`${who}: a shipment body with a second top-level key ${name} is refused with 400 and stores nothing`, async () => {
      await inWorld(async (c) => {
        const person = await personOf(c, who)
        const { fulfillment_id } = await aDraftOf(c, person, 'SHIPMENT')
        const body = {
          shipment: { package_id: await packageId(c, 'Small Box') },
          ...(await second(c)),
        }
        const before = await storedChoices(c, fulfillment_id)

        const res = await as(person, () => patch(fulfillment_id, body))

        assert.equal(res.status, 400, res.text)
        assert.deepEqual(await storedChoices(c, fulfillment_id), before)
      })
    })
  }
}

for (const [key, value] of DROPOFF_KEYS) {
  test(`customer: a draft with the drop-off method refuses ${key} with 400 and stores nothing`, async () => {
    await inWorld(async (c) => {
      const person = await aUser(c)
      const { fulfillment_id } = await aDropoffDraftOf(c, person)
      const sent = await value(c)
      const before = await storedChoices(c, fulfillment_id)

      const res = await as(person, () => patch(fulfillment_id, { dropoff: { [key]: sent } }))

      assert.equal(res.status, 400, res.text)
      assert.deepEqual(await storedChoices(c, fulfillment_id), before)
    })
  })
}
