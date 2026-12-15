import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import type { Response } from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aProduct, aUser } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS],
  })

type Door = (direction: string, user_id?: string) => Promise<Response>

const named = (direction: string, user_id?: string) =>
  user_id === undefined ? { direction } : { direction, user_id }

const lotsDoor: Door = (direction, user_id) =>
  request(app).get('/api/checkout/lots').query(named(direction, user_id))
const checkoutDoor: Door = (direction, user_id) =>
  request(app).get('/api/checkout').query(named(direction, user_id))
const quoteDoor: Door = (direction, user_id) =>
  request(app).get('/api/quotes/checkout').query(named(direction, user_id))

const DOORS: [string, Door][] = [
  ['GET /api/checkout/lots', lotsDoor],
  ['GET /api/checkout', checkoutDoor],
  ['GET /api/quotes/checkout', quoteDoor],
]

const checkoutsOf = async (c: PoolClient, user_id: string): Promise<number> =>
  (
    await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM checkout.checkouts WHERE user_id = $1`,
      [user_id]
    )
  ).rows[0]!.n

async function world(c: PoolClient) {
  const customer = await aUser(c)
  const other = await aUser(c)
  const owner = await anOwner(c)
  const employee = await anEmployee(c)
  await assignTo(c, 'auth.users', customer.id, employee.id)
  const product = await aProduct(c, { display: true })
  await as(customer, async () => {
    const res = await request(app)
      .put('/api/checkout/lots')
      .query({ direction: 'sale' })
      .send({ lots: [{ bullion_id: product.id, quantity: 3 }] })
    assert.equal(res.status, 200, res.text)
  })
  return { customer, other, owner, employee }
}

async function sameAsLower(door: Door, direction: string, id: string): Promise<Response> {
  const lower = await door(direction, id)
  assert.equal(lower.status, 200, `lower case answered ${lower.status}: ${lower.text}`)
  const upper = await door(direction, id.toUpperCase())
  assert.equal(upper.status, lower.status, `upper case answered ${upper.status}: ${upper.text}`)
  assert.deepEqual(upper.body, lower.body)
  return lower
}

test('a customer who names their own id in upper case on the basket read gets their basket', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const upper = w.customer.id.toUpperCase()
    assert.notEqual(upper, w.customer.id, 'the fixture id has no letter to change')

    await as(w.customer, async () => {
      const own = await lotsDoor('sale')
      assert.equal(own.status, 200, own.text)
      assert.equal(own.body.length, 1, 'the fixture basket is empty')

      const lower = await lotsDoor('sale', w.customer.id)
      const named = await lotsDoor('sale', upper)

      assert.equal(lower.status, 200, lower.text)
      assert.equal(named.status, 200, `answered ${named.status}: ${named.text}`)
      assert.deepEqual(named.body, lower.body)
      assert.deepEqual(named.body, own.body)
    })
  })
})

test('a customer who names their own id in upper case on the checkout read gets their checkout', async () => {
  await inWorld(async (c) => {
    const w = await world(c)

    await as(w.customer, async () => {
      const own = await checkoutDoor('sale')
      const same = await sameAsLower(checkoutDoor, 'sale', w.customer.id)
      assert.deepEqual(same.body, own.body)
    })
  })
})

test('a customer who names their own id in upper case on the checkout quote gets their quote', async () => {
  await inWorld(async (c) => {
    const w = await world(c)

    await as(w.customer, async () => {
      await sameAsLower(quoteDoor, 'purchase', w.customer.id)
      assert.equal(await checkoutsOf(c, w.customer.id), 2, 'the upper-case id made another row')
    })
  })
})

test('staff who name a customer in upper case get that customer basket', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const customerOwn = await as(w.customer, () => lotsDoor('sale'))

    for (const [staff, role] of [
      [w.owner, 'owner'],
      [w.employee, 'employee'],
    ] as const) {
      await as(
        staff,
        async () => {
          const read = await sameAsLower(lotsDoor, 'sale', w.customer.id)
          assert.deepEqual(read.body, customerOwn.body, `${role} read another basket`)
          await sameAsLower(checkoutDoor, 'sale', w.customer.id)
          await sameAsLower(quoteDoor, 'purchase', w.customer.id)
        },
        role
      )
    }
    assert.equal(await checkoutsOf(c, w.customer.id), 2, 'an upper-case id made another row')
  })
})

test('a customer who names another user is refused with 403 in either case and no row is written', async () => {
  await inWorld(async (c) => {
    const w = await world(c)

    await as(w.customer, async () => {
      for (const [name, door] of DOORS) {
        for (const id of [w.other.id, w.other.id.toUpperCase()]) {
          const res = await door('sale', id)
          assert.equal(res.status, 403, `${name} with ${id} answered ${res.status}: ${res.text}`)
        }
      }
    })
    assert.equal(await checkoutsOf(c, w.other.id), 0, 'a refused read made a row for the user')
  })
})

for (const [who, role] of [
  ['a customer', 'user'],
  ['an employee', 'employee'],
  ['an owner', 'owner'],
] as const) {
  test(`a user_id that is not a uuid answers 400 for ${who}`, async () => {
    await inWorld(async (c) => {
      const w = await world(c)
      const caller = { user: w.customer, employee: w.employee, owner: w.owner }[role]
      const spellings: [string, string][] = [
        ['text', 'not-a-uuid'],
        ['an id with no hyphens', w.customer.id.replace(/-/g, '')],
        ['an id in braces', `{${w.customer.id}}`],
      ]

      await as(
        caller,
        async () => {
          const not400: string[] = []
          for (const [name, door] of DOORS) {
            for (const [what, value] of spellings) {
              const res = await door('sale', value)
              if (res.status !== 400) not400.push(`${name}, ${what}: ${res.status}`)
            }
          }
          assert.deepEqual(not400, [], 'a value that is not a uuid did not answer 400')
        },
        role
      )
    })
  })
}

test('the checkout doors that parse a body (PUT /lots, PATCH, POST /payout) refuse a user_id in it with 400', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const user_id = w.customer.id

    await as(w.customer, async () => {
      const put = await request(app)
        .put('/api/checkout/lots')
        .query({ direction: 'sale' })
        .send({ lots: [], user_id })
      const patch = await request(app).patch('/api/checkout').send({ direction: 'sale', user_id })
      const payout = await request(app)
        .post('/api/checkout/payout')
        .send({ direction: 'sale', user_id })

      for (const [name, res] of [
        ['PUT /api/checkout/lots', put],
        ['PATCH /api/checkout', patch],
        ['POST /api/checkout/payout', payout],
      ] as const) {
        assert.equal(res.status, 400, `${name} answered ${res.status}: ${res.text}`)
      }
    })
  })
})

const basketLines = async (c: PoolClient, user_id: string, direction: string): Promise<number> =>
  (
    await c.query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM checkout.lots cl
         JOIN checkout.checkouts k ON k.id = cl.checkout_id
        WHERE k.user_id = $1 AND k.direction = $2`,
      [user_id, direction]
    )
  ).rows[0]!.n

const BODY_DOORS: [string, (user_id: string) => Promise<Response>][] = [
  [
    'GET /api/checkout/lots',
    (user_id) =>
      request(app).get('/api/checkout/lots').query({ direction: 'sale' }).send({ user_id }),
  ],
  [
    'DELETE /api/checkout/lots',
    (user_id) =>
      request(app).delete('/api/checkout/lots').query({ direction: 'sale' }).send({ user_id }),
  ],
]

for (const role of ['owner', 'employee'] as const) {
  test(`${role} naming a customer in upper case in the body of GET /api/checkout/lots reads that basket`, async () => {
    await inWorld(async (c) => {
      const w = await world(c)
      const customerOwn = await as(w.customer, () => lotsDoor('sale'))
      assert.equal(customerOwn.body.length, 1, 'the fixture basket is empty')

      await as(
        w[role],
        async () => {
          const own = await lotsDoor('sale')
          assert.deepEqual(own.body, [], 'the fixture caller holds a basket of their own')

          const res = await BODY_DOORS[0]![1](w.customer.id.toUpperCase())

          assert.equal(res.status, 200, `answered ${res.status}: ${res.text}`)
          assert.deepEqual(res.body, customerOwn.body)
        },
        role
      )
    })
  })

  test(`${role} naming a customer in upper case in the body of DELETE /api/checkout/lots empties that basket`, async () => {
    await inWorld(async (c) => {
      const w = await world(c)
      assert.equal(await basketLines(c, w.customer.id, 'sale'), 1, 'the fixture basket is empty')

      await as(
        w[role],
        async () => {
          const res = await BODY_DOORS[1]![1](w.customer.id.toUpperCase())

          assert.equal(res.status, 200, `answered ${res.status}: ${res.text}`)
          assert.equal(res.body.removed, 1)
        },
        role
      )

      assert.equal(await basketLines(c, w.customer.id, 'sale'), 0, 'the basket was not emptied')
    })
  })

  test(`a body user_id that is not a uuid on GET and DELETE /api/checkout/lots is 400 for ${role}`, async () => {
    await inWorld(async (c) => {
      const w = await world(c)
      const values = ['not-a-uuid', w.customer.id.replace(/-/g, ''), `{${w.customer.id}}`]

      await as(
        w[role],
        async () => {
          const not400: string[] = []
          for (const [name, door] of BODY_DOORS) {
            for (const value of values) {
              const res = await door(value)
              if (res.status !== 400) not400.push(`${name}, ${value}: ${res.status}`)
            }
          }
          assert.deepEqual(not400, [], 'a body user_id that is not a uuid did not answer 400')
        },
        role
      )

      assert.equal(
        await basketLines(c, w.customer.id, 'sale'),
        1,
        'a refused delete emptied the basket'
      )
    })
  })
}

test('a customer naming their own id in upper case in the body of GET /api/checkout/lots reads their own basket', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const upper = w.customer.id.toUpperCase()
    assert.notEqual(upper, w.customer.id, 'the fixture id has no letter to change')

    await as(w.customer, async () => {
      const own = await lotsDoor('sale')
      assert.equal(own.body.length, 1, 'the fixture basket is empty')

      const res = await BODY_DOORS[0]![1](upper)

      assert.equal(res.status, 200, `answered ${res.status}: ${res.text}`)
      assert.deepEqual(res.body, own.body)
    })
  })
})

test('a customer who names no user_id on the checkout quote gets their own quote', async () => {
  await inWorld(async (c) => {
    const w = await world(c)

    await as(w.customer, async () => {
      const unnamed = await quoteDoor('sale')
      assert.equal(unnamed.status, 200, `answered ${unnamed.status}: ${unnamed.text}`)

      const named = await quoteDoor('sale', w.customer.id)
      assert.equal(named.status, 200, named.text)
      assert.deepEqual(unnamed.body, named.body)
    })
  })
})

test('an empty user_id on a checkout door and on the checkout quote names no subject', async () => {
  await inWorld(async (c) => {
    const w = await world(c)

    await as(w.customer, async () => {
      for (const [name, door] of DOORS) {
        const unnamed = await door('sale')
        assert.equal(unnamed.status, 200, `${name} unnamed answered ${unnamed.status}`)
        const empty = await door('sale', '')
        assert.equal(
          empty.status,
          200,
          `${name} with user_id= answered ${empty.status}: ${empty.text}`
        )
        assert.deepEqual(empty.body, unnamed.body, `${name} with user_id= read another subject`)
      }
    })

    for (const role of ['owner', 'employee'] as const) {
      await as(
        w[role],
        async () => {
          for (const [name, door] of DOORS) {
            const unnamed = await door('sale')
            const empty = await door('sale', '')
            assert.equal(empty.status, 200, `${role}, ${name}: ${empty.status} ${empty.text}`)
            assert.deepEqual(empty.body, unnamed.body, `${role}, ${name}: read another subject`)
          }
          const lots = await lotsDoor('sale', '')
          assert.deepEqual(lots.body, [], `${role} with user_id= read the customer basket`)
        },
        role
      )
    }
  })
})
