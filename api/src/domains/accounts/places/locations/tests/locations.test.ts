import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as, anonymous } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import {
  aLocation,
  aUser,
  aVisitor,
  onlyOffices,
  type BuiltLocation,
} from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner } from '#shared/testing/roles.ts'

// The offices are read by anyone signed in; every enabled location is read by staff.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.ADDRESSES] })

type Row = {
  id: string
  type: string | null
  enabled: boolean
  organization_id: string
  line_1: string | null
  line_2: string | null
  city: string | null
  state: string | null
  zip: string | null
}

const read = (query: Record<string, string> = {}) => request(app).get('/api/locations').query(query)

type World = {
  offices: BuiltLocation[]
  closed: BuiltLocation
  carrier: BuiltLocation
  refiner: BuiltLocation
}

async function aWorld(c: PoolClient): Promise<World> {
  const offices = await onlyOffices(c, 2)
  return {
    offices,
    closed: await aLocation(c, { type: 'DORADO_OFFICE', enabled: false }),
    carrier: await aLocation(c, { type: 'FEDEX_OFFICE' }),
    refiner: await aLocation(c, { type: 'REFINER_OFFICE' }),
  }
}

const idsOf = (rows: Row[]): string[] => rows.map((row) => row.id).sort()

async function enabledIds(c: PoolClient, organization_id: string | null = null): Promise<string[]> {
  const { rows } = await c.query<{ id: string }>(
    `SELECT id FROM places.locations
      WHERE enabled AND ($1::uuid IS NULL OR organization_id = $1::uuid) ORDER BY id`,
    [organization_id]
  )
  return rows.map((row) => row.id)
}

type Who = 'customer' | 'visitor'
const WHO: Who[] = ['customer', 'visitor']
const personOf = (c: PoolClient, who: Who) => (who === 'visitor' ? aVisitor(c) : aUser(c))

for (const who of WHO) {
  test(`${who}: the location list answers the offices only`, async () => {
    await inWorld(async (c) => {
      const person = await personOf(c, who)
      const world = await aWorld(c)
      const offices = world.offices.map((office) => office.id).sort()

      const res = await as(person, () => read())

      assert.equal(res.status, 200, res.text)
      const rows = res.body as Row[]
      assert.deepEqual(idsOf(rows), offices)
      for (const row of rows) {
        assert.equal(row.type, 'DORADO_OFFICE')
        assert.equal(row.enabled, true)
      }
      const named = new Set(idsOf(rows))
      for (const other of [world.closed, world.carrier, world.refiner]) {
        assert.ok(!named.has(other.id), `${other.type} ${other.enabled} location was listed`)
      }
    })
  })

  test(`${who}: an organization_id in the query string changes nothing`, async () => {
    await inWorld(async (c) => {
      const person = await personOf(c, who)
      const world = await aWorld(c)
      const plain = await as(person, () => read())
      assert.equal(plain.status, 200, plain.text)
      assert.equal(plain.body.length, 2)

      for (const other of [world.carrier, world.refiner, world.offices[0]!]) {
        const res = await as(person, () => read({ organization_id: other.organization_id }))
        assert.equal(res.status, 200, res.text)
        assert.deepEqual(res.body, plain.body, `organization_id of ${other.type} narrowed the list`)
      }
    })
  })

  test(`${who}: an organization_id that is no uuid changes nothing`, async () => {
    await inWorld(async (c) => {
      const person = await personOf(c, who)
      const world = await aWorld(c)

      const res = await as(person, () => read({ organization_id: 'not-a-uuid' }))

      assert.equal(res.status, 200, res.text)
      assert.deepEqual(idsOf(res.body as Row[]), world.offices.map((office) => office.id).sort())
    })
  })
}

test('an office row holds the address line 2 and the zip', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    await onlyOffices(c, 0)
    const suite = await aLocation(c, { type: 'DORADO_OFFICE', line_2: 'Suite 12', zip: '75202' })

    const res = await as(person, () => read())

    assert.equal(res.status, 200, res.text)
    const row = (res.body as Row[]).find((r) => r.id === suite.id)
    assert.ok(row, 'the office was not listed')
    assert.equal(row.line_1, suite.line_1)
    assert.equal(row.line_2, 'Suite 12')
    assert.equal(row.city, suite.city)
    assert.equal(row.state, suite.state)
    assert.equal(row.zip, '75202')
  })
})

test('an office row of a customer is the row staff read', async () => {
  await inWorld(async (c) => {
    const person = await aUser(c)
    const staff = await anOwner(c)
    const world = await aWorld(c)

    const mine = await as(person, () => read())
    const theirs = await as(
      staff,
      () => read({ organization_id: world.offices[0]!.organization_id }),
      'owner'
    )

    assert.equal(mine.status, 200, mine.text)
    assert.equal(theirs.status, 200, theirs.text)
    for (const row of mine.body as Row[]) {
      const same = (theirs.body as Row[]).find((r) => r.id === row.id)
      assert.deepEqual(row, same)
      assert.ok('line_2' in row && 'zip' in row, 'a row lacks line_2 or zip')
    }
  })
})

test('an employee reads every enabled location, with the address line 2 and the zip', async () => {
  await inWorld(async (c) => {
    const employee = await anEmployee(c)
    const world = await aWorld(c)

    const res = await as(employee, () => read(), 'employee')

    assert.equal(res.status, 200, res.text)
    const rows = res.body as Row[]
    assert.deepEqual(idsOf(rows), await enabledIds(c))
    const named = new Set(idsOf(rows))
    for (const kept of [...world.offices, world.carrier, world.refiner]) {
      assert.ok(named.has(kept.id), `${kept.type} location was not listed`)
    }
    assert.ok(!named.has(world.closed.id), 'a disabled location was listed')
    for (const row of rows) assert.ok('line_2' in row && 'zip' in row, 'a row lacks line_2 or zip')
  })
})

test('an employee narrows the list by organization_id', async () => {
  await inWorld(async (c) => {
    const employee = await anEmployee(c)
    const world = await aWorld(c)

    for (const target of [world.refiner, world.carrier, world.offices[0]!]) {
      const res = await as(
        employee,
        () => read({ organization_id: target.organization_id }),
        'employee'
      )
      assert.equal(res.status, 200, res.text)
      const rows = res.body as Row[]
      assert.deepEqual(idsOf(rows), await enabledIds(c, target.organization_id))
      assert.ok(rows.some((row) => row.id === target.id))
      for (const row of rows) assert.equal(row.organization_id, target.organization_id)
    }
  })
})

test('an employee naming an organization_id that is no uuid is refused with 400', async () => {
  await inWorld(async (c) => {
    const employee = await anEmployee(c)
    const res = await as(employee, () => read({ organization_id: 'not-a-uuid' }), 'employee')
    assert.equal(res.status, 400, res.text)
  })
})

test('the location list is refused with 401 when no one is signed in', async () => {
  await inWorld(async () => {
    const res = await anonymous(() => read())
    assert.equal(res.status, 401, res.text)
  })
})
