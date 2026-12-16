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
  aCart,
  aLocation,
  anOrder,
  aUser,
  aVisitor,
  anUnknownId,
  fulfillmentMethodId,
  officesOf,
  onlyOffices,
  type BuiltLocation,
  type BuiltUser,
} from '#shared/testing/builders/index.ts'
import { aRefinerOrder, anOwner } from '#shared/testing/roles.ts'
import { aDraftOf, aPlacedOf, START, storedChoices } from '#shared/testing/fulfillment-choices.ts'
import {
  WRITES,
  aPlaceablePurchase,
  assertLockedFirst,
  assertWriteLockedFirst,
  recorded,
  spansOf,
} from '#shared/testing/draft-lock.ts'
import type { Direction } from '@dorado/contracts'

// The office of a visit: who names it, what a new direct starts with, and what a draft owes.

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
const post = (url: string, body: object) => request(app).post(url).send(body)

const DIRECTIONS: Direction[] = ['purchase', 'sale']

const field = (row: unknown, key: string): unknown => (row as Record<string, unknown> | null)?.[key]

const locationOf = async (c: PoolClient, fulfillment_id: string): Promise<unknown> =>
  field((await storedChoices(c, fulfillment_id)).direct, 'location_id')

const holdLocation = (c: PoolClient, fulfillment_id: string, location_id: string) =>
  c.query(`UPDATE fulfillments.directs SET location_id = $2 WHERE fulfillment_id = $1`, [
    fulfillment_id,
    location_id,
  ])

// Offices set to `count`, the count read back before any request is made.
async function withOffices(c: PoolClient, count: number): Promise<BuiltLocation[]> {
  const built = await onlyOffices(c, count)
  assert.equal((await officesOf(c)).length, count)
  return built
}

const STATES = [
  { name: 'exactly one office', count: 1 },
  { name: 'two offices', count: 2 },
  { name: 'no office', count: 0 },
]

type Elsewhere = Record<'carrier' | 'refiner' | 'closed', BuiltLocation>

async function elsewhere(c: PoolClient): Promise<Elsewhere> {
  return {
    carrier: await aLocation(c, { type: 'FEDEX_OFFICE' }),
    refiner: await aLocation(c, { type: 'REFINER_OFFICE' }),
    closed: await aLocation(c, { type: 'DORADO_OFFICE', enabled: false }),
  }
}

// Customer, sale: the customer chooses the office.
type Who = 'customer' | 'visitor'
const WHO: Who[] = ['customer', 'visitor']
const personOf = (c: PoolClient, who: Who) => (who === 'visitor' ? aVisitor(c) : aUser(c))

for (const who of WHO) {
  test(`${who}: a sale draft clears its location with null`, async () => {
    await inWorld(async (c) => {
      const person = await personOf(c, who)
      const [office] = await withOffices(c, 2)
      const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT', 'sale')
      await holdLocation(c, fulfillment_id, office!.id)
      assert.equal(await locationOf(c, fulfillment_id), office!.id)

      const res = await as(person, () => patch(fulfillment_id, { direct: { location_id: null } }))

      assert.equal(res.status, 200, res.text)
      assert.equal(await locationOf(c, fulfillment_id), null)
    })
  })
}

test('a sale draft takes the second office of two', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const [first, second] = await withOffices(c, 2)
    const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT', 'sale')
    await holdLocation(c, fulfillment_id, first!.id)

    const res = await as(person, () =>
      patch(fulfillment_id, { direct: { location_id: second!.id } })
    )

    assert.equal(res.status, 200, res.text)
    assert.equal(await locationOf(c, fulfillment_id), second!.id)
    assert.equal(res.body.direct.location_id, second!.id)
  })
})

const NOT_AN_OFFICE: [string, keyof Elsewhere | 'unknown'][] = [
  ['a carrier location', 'carrier'],
  ['a refiner location', 'refiner'],
  ['a disabled office', 'closed'],
  ['an id no location holds', 'unknown'],
]

const nameOf = (others: Elsewhere, which: keyof Elsewhere | 'unknown'): string =>
  which === 'unknown' ? anUnknownId() : others[which].id

for (const [what, which] of NOT_AN_OFFICE) {
  test(`a sale draft refuses ${what} with 422 and keeps the row`, async () => {
    await inWorld(async (c) => {
      const person = await aUser(c)
      const [office] = await withOffices(c, 2)
      const others = await elsewhere(c)
      const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT', 'sale')
      await holdLocation(c, fulfillment_id, office!.id)
      const before = await storedChoices(c, fulfillment_id)

      const res = await as(person, () =>
        patch(fulfillment_id, { direct: { location_id: nameOf(others, which), start_time: START } })
      )

      assert.equal(res.status, 422, res.text)
      assert.deepEqual(await storedChoices(c, fulfillment_id), before)
    })
  })
}

// Customer, purchase: the customer does not choose.
const NAMED_ON_PURCHASE: [string, (c: PoolClient) => Promise<string>][] = [
  ['an office', async (c) => (await officesOf(c))[0]!],
  ['a carrier location', async (c) => (await aLocation(c, { type: 'FEDEX_OFFICE' })).id],
  ['a disabled office', async (c) => (await aLocation(c, { enabled: false })).id],
  ['an id no location holds', async () => anUnknownId()],
]

for (const [what, name] of NAMED_ON_PURCHASE) {
  test(`a purchase draft refuses ${what} with 403 and writes nothing`, async () => {
    await inWorld(async (c) => {
      const person = await aUser(c)
      await withOffices(c, 2)
      const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT')
      const location_id = await name(c)
      const before = await storedChoices(c, fulfillment_id)

      const res = await as(person, () => patch(fulfillment_id, { direct: { location_id } }))

      assert.equal(res.status, 403, res.text)
      assert.deepEqual(await storedChoices(c, fulfillment_id), before)
    })
  })
}

test('a purchase draft refuses null for its location with 403 and keeps the office it holds', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const [office] = await withOffices(c, 2)
    const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT')
    await holdLocation(c, fulfillment_id, office!.id)
    const before = await storedChoices(c, fulfillment_id)

    const res = await as(person, () => patch(fulfillment_id, { direct: { location_id: null } }))

    assert.equal(res.status, 403, res.text)
    assert.equal(await locationOf(c, fulfillment_id), office!.id)
    assert.deepEqual(await storedChoices(c, fulfillment_id), before)
  })
})

// A draft whose method is of the other direction than its checkout, as staff set_method allows.
async function aDraftOnTheOtherMethod(
  c: PoolClient,
  person: BuiltUser,
  direction: Direction
): Promise<string> {
  const other: Direction = direction === 'purchase' ? 'sale' : 'purchase'
  const staff = await anOwner(c)
  const { fulfillment_id, checkout_id } = await aDraftOf(c, person, 'SHIPMENT', direction)
  const method_id = await fulfillmentMethodId(c, 'APPOINTMENT', other)

  const res = await as(
    staff,
    () => post('/api/fulfillments/set_method', { fulfillment_id, method_id }),
    'owner'
  )

  assert.equal(res.status, 200, res.text)
  assert.equal(res.body.method.direction, other)
  const { rows } = await c.query(`SELECT direction FROM checkout.checkouts WHERE id = $1`, [
    checkout_id,
  ])
  assert.equal(rows[0].direction, direction)
  return fulfillment_id
}

test('a purchase checkout on a sale method refuses an office from the customer with 403 and writes nothing', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const [office] = await withOffices(c, 2)
    const fulfillment_id = await aDraftOnTheOtherMethod(c, person, 'purchase')
    const before = await storedChoices(c, fulfillment_id)

    const res = await as(person, () =>
      patch(fulfillment_id, { direct: { location_id: office!.id } })
    )

    assert.equal(res.status, 403, res.text)
    assert.deepEqual(await storedChoices(c, fulfillment_id), before)
  })
})

test('a sale checkout on a purchase method stores an office the customer names', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const [office] = await withOffices(c, 2)
    const fulfillment_id = await aDraftOnTheOtherMethod(c, person, 'sale')

    const res = await as(person, () =>
      patch(fulfillment_id, { direct: { location_id: office!.id } })
    )

    assert.equal(res.status, 200, res.text)
    assert.equal(await locationOf(c, fulfillment_id), office!.id)
  })
})

test('a sale checkout on a purchase method refuses a carrier location with 422 and keeps the row', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const [office] = await withOffices(c, 2)
    const { carrier } = await elsewhere(c)
    const fulfillment_id = await aDraftOnTheOtherMethod(c, person, 'sale')
    await holdLocation(c, fulfillment_id, office!.id)
    const before = await storedChoices(c, fulfillment_id)

    const res = await as(person, () =>
      patch(fulfillment_id, { direct: { location_id: carrier.id } })
    )

    assert.equal(res.status, 422, res.text)
    assert.deepEqual(await storedChoices(c, fulfillment_id), before)
  })
})

// The direction is read inside the locked transaction of the write.
test('a customer PATCH of a sale direct draft takes the checkout lock first and stores the office', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const [office] = await withOffices(c, 2)
    const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT', 'sale')
    const { log, via, stop } = recorded()

    const res = await as(person, () =>
      patch(fulfillment_id, { direct: { location_id: office!.id } })
    ).finally(stop)

    assert.equal(res.status, 200, res.text)
    assertWriteLockedFirst(log, via, 'PATCH of a sale direct draft', { guard: true })
    assert.equal(await locationOf(c, fulfillment_id), office!.id)
  })
})

test('a customer PATCH of a purchase direct draft naming a location is refused inside the locked transaction and writes nothing', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const [office] = await withOffices(c, 2)
    const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT')
    const { log, via, stop } = recorded()

    const res = await as(person, () =>
      patch(fulfillment_id, { direct: { location_id: office!.id } })
    ).finally(stop)

    assert.equal(res.status, 403, res.text)
    assert.deepEqual(log.filter(WRITES), [])
    const span = spansOf(log, via).find((s) => s.ended === 'ROLLBACK')
    assert.ok(span, 'the refusal ran in no transaction that rolled back')
    assertLockedFirst(log, via, span, 'the refused PATCH of a purchase direct draft')
  })
})

// A direct starts at the office when there is exactly one.
const expectedOffice = (offices: BuiltLocation[]): string | null =>
  offices.length === 1 ? offices[0]!.id : null

for (const direction of DIRECTIONS) {
  for (const state of STATES) {
    test(`a customer POST /api/fulfillments with an appointment method (${direction}, ${state.name}) makes a direct at ${state.count === 1 ? 'the office' : 'no location'}`, async () => {
      await inWorld(async (c) => {
        const person = await aUser(c)
        const offices = await withOffices(c, state.count)
        const cart = await aCart(c, person, { direction })
        const method_id = await fulfillmentMethodId(c, 'APPOINTMENT', direction)

        const res = await as(person, () =>
          post('/api/fulfillments', { checkout_id: cart.id, method_id })
        )

        assert.equal(res.status, 200, res.text)
        assert.equal(res.body.direct.location_id, expectedOffice(offices))
        assert.equal(await locationOf(c, res.body.fulfillment.id), expectedOffice(offices))
      })
    })
  }

  test(`a customer POST /api/fulfillments that moves a draft onto an appointment method (${direction}) makes a direct at the office`, async () => {
    await inWorld(async (c) => {
      const person = await aUser(c)
      const offices = await withOffices(c, 1)
      const { fulfillment_id, checkout_id } = await aDraftOf(c, person, 'SHIPMENT', direction)
      const method_id = await fulfillmentMethodId(c, 'APPOINTMENT', direction)

      const res = await as(person, () => post('/api/fulfillments', { checkout_id, method_id }))

      assert.equal(res.status, 200, res.text)
      assert.equal(res.body.fulfillment.id, fulfillment_id)
      assert.equal(await locationOf(c, fulfillment_id), offices[0]!.id)
    })
  })

  for (const state of STATES) {
    test(`a staff set_method to a direct method (${direction}, ${state.name}) makes a direct at ${state.count === 1 ? 'the office' : 'no location'}`, async () => {
      await inWorld(async (c) => {
        const person = await aUser(c)
        const staff = await anOwner(c)
        const offices = await withOffices(c, state.count)
        const { fulfillment_id } = await aDraftOf(c, person, 'SHIPMENT', direction)
        const method_id = await fulfillmentMethodId(c, 'APPOINTMENT', direction)

        const res = await as(
          staff,
          () => post('/api/fulfillments/set_method', { fulfillment_id, method_id }),
          'owner'
        )

        assert.equal(res.status, 200, res.text)
        assert.equal(await locationOf(c, fulfillment_id), expectedOffice(offices))
      })
    })
  }

  for (const state of STATES.slice(0, 2)) {
    test(`a staff POST /api/fulfillments for an order with a direct method (${direction}, ${state.name}) makes a direct at ${state.count === 1 ? 'the office' : 'no location'}`, async () => {
      await inWorld(async (c) => {
        const person = await aUser(c)
        const staff = await anOwner(c)
        const offices = await withOffices(c, state.count)
        const order = await anOrder(c, person, { direction })
        const method_id = await fulfillmentMethodId(c, 'APPOINTMENT', direction)

        const res = await as(
          staff,
          () => post('/api/fulfillments', { order_id: order.id, method_id }),
          'owner'
        )

        assert.equal(res.status, 200, res.text)
        assert.equal(await locationOf(c, res.body.fulfillment.id), expectedOffice(offices))
      })
    })
  }
}

test('a staff POST /api/fulfillments for a refining order with a direct method makes a direct at the office', async () => {
  await inWorld(async (c) => {
    const staff = await anOwner(c)
    const offices = await withOffices(c, 1)
    const refining = await aRefinerOrder(c, null)
    const method_id = await fulfillmentMethodId(c, 'APPOINTMENT', 'purchase')

    const res = await as(
      staff,
      () => post('/api/fulfillments', { refining_order_id: refining.id, method_id }),
      'owner'
    )

    assert.equal(res.status, 200, res.text)
    assert.equal(await locationOf(c, res.body.fulfillment.id), offices[0]!.id)
  })
})

// A fulfillment with a direct method and no direct row yet.
async function aFulfillmentWithNoDirect(c: PoolClient, direction: Direction): Promise<string> {
  const order = await anOrder(c, await aUser(c), { direction })
  const method_id = await fulfillmentMethodId(c, 'APPOINTMENT', direction)
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO fulfillments.fulfillments (id, order_id, method_id, status)
     VALUES (gen_random_uuid(), $1, $2, 'PENDING') RETURNING id`,
    [order.id, method_id]
  )
  return rows[0]!.id
}

for (const direction of DIRECTIONS) {
  test(`schedule_direct that makes the direct row (${direction}) with no location names the office`, async () => {
    await inWorld(async (c) => {
      const staff = await anOwner(c)
      const offices = await withOffices(c, 1)
      const fulfillment_id = await aFulfillmentWithNoDirect(c, direction)

      const res = await as(
        staff,
        () =>
          post('/api/fulfillments/schedule_direct', {
            fulfillment_id,
            direct: { start_time: START },
          }),
        'owner'
      )

      assert.equal(res.status, 200, res.text)
      assert.equal(await locationOf(c, fulfillment_id), offices[0]!.id)
    })
  })

  test(`schedule_direct that makes the direct row (${direction}) with a location keeps that location`, async () => {
    await inWorld(async (c) => {
      const staff = await anOwner(c)
      await withOffices(c, 1)
      const { carrier } = await elsewhere(c)
      const fulfillment_id = await aFulfillmentWithNoDirect(c, direction)

      const res = await as(
        staff,
        () =>
          post('/api/fulfillments/schedule_direct', {
            fulfillment_id,
            direct: { location_id: carrier.id, start_time: START },
          }),
        'owner'
      )

      assert.equal(res.status, 200, res.text)
      assert.equal(await locationOf(c, fulfillment_id), carrier.id)
    })
  })
}

test('schedule_direct that makes the direct row with two offices leaves the location empty', async () => {
  await inWorld(async (c) => {
    const staff = await anOwner(c)
    await withOffices(c, 2)
    const fulfillment_id = await aFulfillmentWithNoDirect(c, 'purchase')

    const res = await as(
      staff,
      () =>
        post('/api/fulfillments/schedule_direct', {
          fulfillment_id,
          direct: { start_time: START },
        }),
      'owner'
    )

    assert.equal(res.status, 200, res.text)
    assert.equal(await locationOf(c, fulfillment_id), null)
  })
})

// What a draft owes.
const OWED = [
  { direction: 'purchase', count: 2, owes: ['start_time'] },
  { direction: 'purchase', count: 1, owes: ['start_time'] },
  { direction: 'sale', count: 2, owes: ['location_id', 'start_time'] },
  { direction: 'sale', count: 1, owes: ['start_time'] },
] as const

for (const { direction, count, owes } of OWED) {
  test(`a new ${direction} direct draft with ${count} office${count === 1 ? '' : 's'} owes ${owes.join(' and ')}`, async () => {
    await inWorld(async (c) => {
      const person = await aUser(c)
      await withOffices(c, count)
      const cart = await aCart(c, person, { direction })
      const method_id = await fulfillmentMethodId(c, 'APPOINTMENT', direction)

      const res = await as(person, () =>
        post('/api/fulfillments', { checkout_id: cart.id, method_id })
      )

      assert.equal(res.status, 200, res.text)
      assert.deepEqual(res.body.missing, owes)
    })
  })
}

test('a purchase draft that holds a start time and no location owes nothing', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    await withOffices(c, 2)
    const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT')

    const res = await as(person, () => patch(fulfillment_id, { direct: { start_time: START } }))

    assert.equal(res.status, 200, res.text)
    assert.equal(res.body.direct.location_id, null)
    assert.deepEqual(res.body.missing, [])
  })
})

test('a sale draft that holds a start time and an office owes nothing', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const [office] = await withOffices(c, 2)
    const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT', 'sale')

    const res = await as(person, () =>
      patch(fulfillment_id, { direct: { location_id: office!.id, start_time: START } })
    )

    assert.equal(res.status, 200, res.text)
    assert.deepEqual(res.body.missing, [])
  })
})

test('a purchase direct with a start time and two offices is placed with no location', async () => {
  await inWorld(async (c) => {
    await withOffices(c, 2)
    const draft = await aPlaceablePurchase(c, 'DIRECT', {
      choices: { direct: { start_time: START } },
    })
    assert.equal(await locationOf(c, draft.fulfillment_id), null)

    const order = await place.place(draft.checkout_id, NO_WORLD)

    assert.ok(order.order.id, 'the placement made no order')
    const stored = await storedChoices(c, draft.fulfillment_id)
    assert.equal(stored.fulfillment?.order_id, order.order.id)
    assert.equal(field(stored.direct, 'location_id'), null)
  })
})

// Staff take any location, in both directions.
for (const direction of DIRECTIONS) {
  test(`a staff PATCH of a ${direction} draft stores a location that is no office, and null clears it`, async () => {
    await inWorld(async (c) => {
      const person = await aUser(c)
      const staff = await anOwner(c)
      const [office] = await withOffices(c, 2)
      const others = await elsewhere(c)
      const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT', direction)

      for (const named of [others.carrier, others.refiner, others.closed, office!]) {
        const res = await as(
          staff,
          () => patch(fulfillment_id, { direct: { location_id: named.id } }),
          'owner'
        )
        assert.equal(res.status, 200, res.text)
        assert.equal(await locationOf(c, fulfillment_id), named.id)
      }
      const cleared = await as(
        staff,
        () => patch(fulfillment_id, { direct: { location_id: null } }),
        'owner'
      )
      assert.equal(cleared.status, 200, cleared.text)
      assert.equal(await locationOf(c, fulfillment_id), null)
    })
  })

  test(`schedule_direct of a ${direction} draft stores a location that is no office`, async () => {
    await inWorld(async (c) => {
      const person = await aUser(c)
      const staff = await anOwner(c)
      await withOffices(c, 2)
      const others = await elsewhere(c)
      const { fulfillment_id } = await aDraftOf(c, person, 'DIRECT', direction)

      for (const named of [others.carrier, others.refiner, others.closed]) {
        const res = await as(
          staff,
          () =>
            post('/api/fulfillments/schedule_direct', {
              fulfillment_id,
              direct: { location_id: named.id, start_time: START },
            }),
          'owner'
        )
        assert.equal(res.status, 200, res.text)
        assert.equal(await locationOf(c, fulfillment_id), named.id)
      }
    })
  })
}

test('staff name the office of a placed purchase that has none, and a location that is no office', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const staff = await anOwner(c)
    const [office] = await withOffices(c, 2)
    const others = await elsewhere(c)
    const { fulfillment_id } = await aPlacedOf(c, person, 'DIRECT')
    assert.equal(await locationOf(c, fulfillment_id), null)

    for (const named of [office!, others.carrier]) {
      const res = await as(
        staff,
        () => patch(fulfillment_id, { direct: { location_id: named.id } }),
        'owner'
      )
      assert.equal(res.status, 200, res.text)
      assert.equal(await locationOf(c, fulfillment_id), named.id)
    }
  })
})
