import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser, anAdmin, anAddress, anOrder } from '#shared/testing/builders/index.ts'
import type { BuiltUser } from '#shared/testing/builders/index.ts'
import {
  HOLDS,
  PARCEL_HOLDS,
  aDraftNaming,
  aPlacedOrder,
  aPlacedOrderHolding,
  cancelled,
  completed,
  namingWithoutOwner,
  orderAddressRows,
  parcelColumn,
  rowsAround,
  type Choose,
  type Hold,
} from '#shared/testing/address-lock.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

type Entry = {
  address: { id: string }
  locked: boolean
  actions: { edit: boolean; remove: boolean; set_default: boolean }
}

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS],
  })

const choosingAs =
  (who: BuiltUser): Choose =>
  async (fulfillment_id, body) => {
    const res = await as(who, () =>
      request(app).patch(`/api/fulfillments/${fulfillment_id}`).send(body)
    )
    assert.equal(res.status, 200, res.text)
  }

const POSTAL = {
  line_1: '6100 Main St',
  line_2: null,
  city: 'Houston',
  state: 'TX',
  zip: '77005',
  country: 'United States',
  country_code: 'US',
  phone_number: '7135550100',
}

const edit = (who: BuiltUser, address_id: string) =>
  as(who, () =>
    request(app)
      .patch(`/api/addresses/${address_id}`)
      .send({
        address: { ...POSTAL, line_1: '6100 Main St Suite 200' },
        user_address: { recipient_name: 'Edited Recipient', label: 'Edited' },
      })
  )

const relabel = (who: BuiltUser, address_id: string) =>
  as(who, () =>
    request(app)
      .patch(`/api/addresses/${address_id}`)
      .send({ user_address: { label: 'Renamed' } })
  )

const remove = (who: BuiltUser, address_id: string) =>
  as(who, () => request(app).delete(`/api/addresses/${address_id}`))

const refused = (res: { status: number; text: string }) => {
  assert.equal(res.status, 409, res.text)
  assert.match(res.text, /active order/)
}

async function read(who: BuiltUser, address_id: string): Promise<boolean> {
  const one = await as(who, () => request(app).get(`/api/addresses/${address_id}`))
  assert.equal(one.status, 200, one.text)
  const list = await as(who, () => request(app).get('/api/addresses'))
  assert.equal(list.status, 200, list.text)
  const entry = (list.body as Entry[]).find((e) => e.address.id === address_id)
  assert.ok(entry, `address ${address_id} is not in the list`)
  assert.equal(entry.locked, one.body.locked, 'the list and the one-row read disagree on locked')
  assert.equal(one.body.actions.edit, !one.body.locked, 'edit does not follow locked')
  assert.equal(one.body.actions.remove, !one.body.locked, 'remove does not follow locked')
  assert.deepEqual(entry.actions, one.body.actions, 'the list and the one-row read disagree')
  return one.body.locked
}

for (const hold of HOLDS) {
  test(`${hold}: an order in work holding the address refuses edit and delete and changes no row`, async () => {
    await inWorld(async (c) => {
      const admin = await anAdmin(c)
      const w = await aPlacedOrderHolding(c, hold, choosingAs(admin))
      const parcel = hold === 'source' ? null : { fulfillment_id: w.fulfillment_id, hold }
      const around = () => rowsAround(c, w.held.id, w.customer.id, parcel)
      const before = await around()
      assert.ok(before.address && before.book, 'the fixture address has no rows')
      if (parcel) assert.equal(before.parcel, w.held.id, 'the parcel does not name the address')

      assert.equal(await read(w.customer, w.held.id), true)

      refused(await remove(w.customer, w.held.id))
      assert.deepEqual(await around(), before, 'the refused delete changed a row')

      refused(await edit(w.customer, w.held.id))
      assert.deepEqual(await around(), before, 'the refused edit changed a row')

      refused(await relabel(w.customer, w.held.id))
      assert.deepEqual(await around(), before, 'the refused relabel changed a row')
    })
  })
}

test('recipient: a sale in work whose outbound parcel names the address refuses edit and delete', async () => {
  await inWorld(async (c) => {
    const admin = await anAdmin(c)
    const w = await aPlacedOrderHolding(c, 'recipient', choosingAs(admin), { direction: 'sale' })
    const parcel = { fulfillment_id: w.fulfillment_id, hold: 'recipient' as const }
    const before = await rowsAround(c, w.held.id, w.customer.id, parcel)
    assert.equal(before.parcel, w.held.id, 'the parcel does not name the address')

    assert.equal(await read(w.customer, w.held.id), true)

    refused(await remove(w.customer, w.held.id))
    refused(await edit(w.customer, w.held.id))
    assert.deepEqual(await rowsAround(c, w.held.id, w.customer.id, parcel), before)
  })
})

const ENDINGS = [
  { name: 'Completed', end: completed },
  { name: 'Cancelled', end: cancelled },
] as const

for (const { name, end } of ENDINGS) {
  for (const hold of HOLDS) {
    test(`${hold}: the address is free to edit and delete once the order is ${name}`, async () => {
      await inWorld(async (c) => {
        const admin = await anAdmin(c)
        const w = await aPlacedOrderHolding(c, hold, choosingAs(admin))
        assert.equal(await read(w.customer, w.held.id), true, 'the order in work does not lock')
        const record = await orderAddressRows(c, w.order.id)

        await end(c, w.order)

        assert.equal(await read(w.customer, w.held.id), false)
        const edited = await edit(w.customer, w.held.id)
        assert.equal(edited.status, 200, edited.text)

        const removed = await remove(w.customer, w.held.id)
        assert.equal(removed.status, 200, removed.text)
        assert.equal(removed.body.address.id, w.held.id)

        const after = await as(w.customer, () => request(app).get(`/api/addresses/${w.held.id}`))
        assert.equal(after.status, 404, 'the deleted address is in the book')
        assert.deepEqual(
          await orderAddressRows(c, w.order.id),
          record,
          "the order's own rows changed"
        )
      })
    })
  }
}

for (const hold of PARCEL_HOLDS) {
  test(`${hold}: an address a draft names is edited and deleted, and the draft's column is cleared`, async () => {
    await inWorld(async (c) => {
      const customer = await aUser(c)
      const d = await aDraftNaming(c, hold, choosingAs(customer), customer)
      assert.equal(await parcelColumn(c, d.fulfillment_id, hold), d.held.id)

      assert.equal(await read(customer, d.held.id), false)
      const edited = await edit(customer, d.held.id)
      assert.equal(edited.status, 200, edited.text)

      const removed = await remove(customer, d.held.id)
      assert.equal(removed.status, 200, removed.text)
      assert.equal(
        await parcelColumn(c, d.fulfillment_id, hold),
        null,
        'the draft names the deleted address'
      )
    })
  })
}

test("source: another customer's order in work does not lock the address", async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const stranger = await aUser(c)
    const mine = await anAddress(c, customer)
    await anOrder(c, stranger, { direction: 'purchase' }).withLots(1).withAddress(mine)

    assert.equal(await read(customer, mine.id), false)
    const edited = await edit(customer, mine.id)
    assert.equal(edited.status, 200, edited.text)
    const removed = await remove(customer, mine.id)
    assert.equal(removed.status, 200, removed.text)
  })
})

for (const hold of PARCEL_HOLDS) {
  test(`${hold}: a parcel of another customer's order in work does not lock the address`, async () => {
    await inWorld(async (c) => {
      const customer = await aUser(c)
      const stranger = await aUser(c)
      const mine = await anAddress(c, customer)
      const theirs = await anAddress(c, stranger)
      const placed = await aPlacedOrder(c, stranger, theirs, { hold })
      await namingWithoutOwner(c, placed.fulfillment_id, hold, mine.id)

      assert.equal(await read(customer, mine.id), false)
      const edited = await edit(customer, mine.id)
      assert.equal(edited.status, 200, edited.text)
    })
  })
}

test('the list and the one-row read agree on locked for every address of a book', async () => {
  await inWorld(async (c) => {
    const customer = await aUser(c)
    const admin = await anAdmin(c)
    const choose = choosingAs(admin)
    const expected: { what: string; address_id: string; locked: boolean }[] = []

    for (const hold of HOLDS as readonly Hold[]) {
      const w = await aPlacedOrderHolding(c, hold, choose, { customer })
      expected.push({ what: `${hold} held`, address_id: w.held.id, locked: true })
      expected.push({ what: `${hold} order source`, address_id: w.source.id, locked: true })
      expected.push({ what: `${hold} spare`, address_id: w.spare.id, locked: false })
    }
    for (const { name, end } of ENDINGS) {
      for (const hold of ['source', 'shipper'] as const) {
        const w = await aPlacedOrderHolding(c, hold, choose, { customer })
        await end(c, w.order)
        expected.push({ what: `${hold} held, ${name}`, address_id: w.held.id, locked: false })
        expected.push({ what: `${hold} source, ${name}`, address_id: w.source.id, locked: false })
      }
    }
    const draft = await aDraftNaming(c, 'recipient', choosingAs(customer), customer)
    expected.push({ what: 'draft recipient', address_id: draft.held.id, locked: false })

    for (const e of expected) {
      assert.equal(await read(customer, e.address_id), e.locked, e.what)
    }
  })
})
