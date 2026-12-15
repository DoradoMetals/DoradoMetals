import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as, asAdmin, anonymous } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'
import {
  CUSTOMER_KEYS,
  STAFF_KEYS,
  aPdfBody,
  documentsOf,
  idsTheOrderDoesNotHold,
  importing,
  keysOf,
  sharing,
  stateOf,
  statesOf,
} from '#shared/testing/document-imports.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inOrders = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.ORDERS, LOCKS.FULFILLMENTS, LOCKS.USERS],
  })

const world = async (c: PoolClient) => {
  const customer = await aUser(c)
  const employee = await anEmployee(c)
  const order = await anOrder(c, customer, { direction: 'purchase' }).withLots(1)
  await assignTo(c, 'orders.orders', order.id, employee.id)
  return { customer, employee, order }
}

const imported = (order_id: string, kind = 'invoice', bytes = aPdfBody(kind)) =>
  asAdmin(TEST_ACTOR, async () => {
    const res = await importing(app, order_id, kind, bytes)
    assert.equal(res.status, 201, res.text)
    return res.body.pdf_id as string
  })

const SHARE = { shared: true }
const UNSHARE = { shared: false }

test('staff share an import: the stamp names them and the customer list then holds the import row', async () => {
  await inOrders(async (c) => {
    const { customer, employee, order } = await world(c)
    const bytes = aPdfBody('invoice')
    const pdf_id = await imported(order.id, 'invoice', bytes)

    const staffRow = await as(employee, async () => {
      const res = await sharing(app, order.id, pdf_id, SHARE)
      assert.equal(res.status, 200, res.text)
      assert.deepEqual(keysOf(res.body), STAFF_KEYS)
      assert.equal(res.body.pdf_id, pdf_id)
      assert.equal(res.body.imported, true)
      assert.equal(res.body.shared_by_id, employee.id)
      assert.ok(!Number.isNaN(Date.parse(res.body.shared_at)), 'shared_at is not a time')
      const listed = (await documentsOf(app, order.id)).find((row) => row.pdf_id === pdf_id)
      assert.deepEqual(listed, res.body)
      return res.body
    })

    const stored = await stateOf(c, pdf_id)
    assert.ok(stored.shared_at instanceof Date, 'the row holds no share time')
    assert.equal(stored.shared_by_id, employee.id)

    await as(customer, async () => {
      const list = await documentsOf(app, order.id)
      const row = list.find((r) => r.imported === true)
      assert.ok(row, 'the shared import is not in the customer list')
      assert.deepEqual(keysOf(row), CUSTOMER_KEYS)
      assert.deepEqual(row, {
        kind: 'invoice',
        name: 'Invoice',
        pdf_id,
        size_bytes: bytes.length,
        created_at: staffRow.created_at,
        imported: true,
        available: true,
      })
      const generated = list.find((r) => r.kind === 'invoice' && r.imported === false)
      assert.equal(generated?.available, false)
      assert.equal(generated?.pdf_id, null)
    })
  })
})

test('sharing a shared import changes nothing', async () => {
  await inOrders(async (c) => {
    const { employee, order } = await world(c)
    const second = await anOwner(c)
    const pdf_id = await imported(order.id)

    const first = await as(employee, () => sharing(app, order.id, pdf_id, SHARE))
    assert.equal(first.status, 200, first.text)
    await c.query(
      `UPDATE media.pdfs SET shared_at = date_trunc('second', shared_at) - interval '1 day'
        WHERE id = $1`,
      [pdf_id]
    )
    const held = await stateOf(c, pdf_id)
    assert.equal(held.shared_by_id, employee.id)

    const again = await as(second, () => sharing(app, order.id, pdf_id, SHARE))
    assert.equal(again.status, 200, again.text)
    assert.equal(again.body.shared_by_id, employee.id)
    assert.equal(Date.parse(again.body.shared_at), held.shared_at!.getTime())
    const after = await stateOf(c, pdf_id)
    assert.equal(after.shared_by_id, held.shared_by_id)
    assert.equal(after.shared_at!.getTime(), held.shared_at!.getTime())
  })
})

test('stopping a share clears both values and takes the import out of the customer list', async () => {
  await inOrders(async (c) => {
    const { customer, employee, order } = await world(c)
    const pdf_id = await imported(order.id)

    await as(employee, async () => {
      const shared = await sharing(app, order.id, pdf_id, SHARE)
      assert.equal(shared.status, 200, shared.text)
      const stopped = await sharing(app, order.id, pdf_id, UNSHARE)
      assert.equal(stopped.status, 200, stopped.text)
      assert.equal(stopped.body.shared_at, null)
      assert.equal(stopped.body.shared_by_id, null)
      assert.equal(stopped.body.imported, true)
      assert.equal(stopped.body.pdf_id, pdf_id)

      const kept = (await documentsOf(app, order.id)).find((row) => row.pdf_id === pdf_id)
      assert.equal(kept?.shared_at, null)
      assert.equal(kept?.shared_by_id, null)

      const again = await sharing(app, order.id, pdf_id, UNSHARE)
      assert.equal(again.status, 200, again.text)
      assert.equal(again.body.shared_at, null)
    })

    const stored = await stateOf(c, pdf_id)
    assert.equal(stored.shared_at, null)
    assert.equal(stored.shared_by_id, null)

    await as(customer, async () => {
      const list = await documentsOf(app, order.id)
      assert.ok(!list.some((row) => row.imported === true), 'the customer kept the import')
    })
  })
})

test('sharing again after a stop stamps the new staff user', async () => {
  await inOrders(async (c) => {
    const { employee, order } = await world(c)
    const pdf_id = await imported(order.id)

    const first = await as(employee, () => sharing(app, order.id, pdf_id, SHARE))
    assert.equal(first.body.shared_by_id, employee.id)
    const stopped = await as(employee, () => sharing(app, order.id, pdf_id, UNSHARE))
    assert.equal(stopped.status, 200, stopped.text)

    const owner = await anOwner(c)
    const second = await as(owner, () => sharing(app, order.id, pdf_id, SHARE))
    assert.equal(second.status, 200, second.text)
    assert.equal(second.body.shared_by_id, owner.id)
    assert.equal((await stateOf(c, pdf_id)).shared_by_id, owner.id)
  })
})

test('a customer, a stranger and a visitor cannot change a share', async () => {
  await inOrders(async (c) => {
    const { customer, employee, order } = await world(c)
    const stranger = await aUser(c)
    const shared = await imported(order.id, 'invoice')
    const internal = await imported(order.id, 'shipping_instructions')
    const live = await as(employee, () => sharing(app, order.id, shared, SHARE))
    assert.equal(live.status, 200, live.text)
    const held = await statesOf(c, [shared, internal])

    const callers = [
      { who: 'customer', status: 403, run: (fn: () => Promise<unknown>) => as(customer, fn) },
      { who: 'stranger', status: 403, run: (fn: () => Promise<unknown>) => as(stranger, fn) },
      { who: 'visitor', status: 401, run: (fn: () => Promise<unknown>) => anonymous(fn) },
    ]
    for (const { who, status, run } of callers) {
      await run(async () => {
        for (const pdf_id of [shared, internal]) {
          for (const body of [SHARE, UNSHARE, { nonsense: true }]) {
            const res = await sharing(app, order.id, pdf_id, body)
            assert.equal(res.status, status, `${who} ${JSON.stringify(body)}: ${res.text}`)
          }
        }
      })
      assert.deepEqual(await statesOf(c, [shared, internal]), held, `${who} changed a share`)
    }
  })
})

test('an employee the order is not assigned to is refused, and an assigned one or an owner is not', async () => {
  await inOrders(async (c) => {
    const { employee, order } = await world(c)
    const other = await anEmployee(c)
    const pdf_id = await imported(order.id)
    const held = await statesOf(c, [pdf_id])

    await as(other, async () => {
      for (const body of [SHARE, UNSHARE]) {
        const res = await sharing(app, order.id, pdf_id, body)
        assert.equal(res.status, 403, res.text)
      }
    })
    assert.deepEqual(await statesOf(c, [pdf_id]), held, 'an unassigned employee changed a share')

    const mine = await as(employee, () => sharing(app, order.id, pdf_id, SHARE))
    assert.equal(mine.status, 200, mine.text)
    const owned = await as(await anOwner(c), () => sharing(app, order.id, pdf_id, UNSHARE))
    assert.equal(owned.status, 200, owned.text)
  })
})

test('a body with another key, no key or a value that is not a boolean is a 400 and changes nothing', async () => {
  await inOrders(async (c) => {
    const { employee, order } = await world(c)
    const pdf_id = await imported(order.id)
    await as(employee, async () => {
      const live = await sharing(app, order.id, pdf_id, SHARE)
      assert.equal(live.status, 200, live.text)
    })
    const held = await stateOf(c, pdf_id)

    await as(employee, async () => {
      const refused: unknown[] = [
        { shared: true, extra: 1 },
        { shared: false, extra: 1 },
        {},
        { extra: true },
        { shared: 'true' },
        { shared: 'false' },
        { shared: 1 },
        { shared: 0 },
        { shared: null },
        { shared: [true] },
        [],
      ]
      for (const body of refused) {
        const res = await sharing(app, order.id, pdf_id, body)
        assert.equal(res.status, 400, `${JSON.stringify(body)}: ${res.text}`)
        assert.deepEqual(await stateOf(c, pdf_id), held, `${JSON.stringify(body)} changed the row`)
      }
      const bare = await request(app).patch(`/api/orders/${order.id}/imports/${pdf_id}`)
      assert.equal(bare.status, 400, bare.text)
      assert.deepEqual(await stateOf(c, pdf_id), held)
    })
  })
})

test('a malformed id is a 400 and changes nothing', async () => {
  await inOrders(async (c) => {
    const { order } = await world(c)
    const pdf_id = await imported(order.id)
    const held = await stateOf(c, pdf_id)

    await asAdmin(TEST_ACTOR, async () => {
      for (const bad of ['not-a-uuid', '123', 'zzzzzzzz-zzzz-4zzz-8zzz-zzzzzzzzzzzz']) {
        const badImport = await sharing(app, order.id, bad, SHARE)
        assert.equal(badImport.status, 400, `${bad}: ${badImport.text}`)
        const badOrder = await sharing(app, bad, pdf_id, SHARE)
        assert.equal(badOrder.status, 400, `${bad}: ${badOrder.text}`)
      }
      assert.deepEqual(await stateOf(c, pdf_id), held, 'a malformed id changed the row')
      const live = await sharing(app, order.id, pdf_id, SHARE)
      assert.equal(live.status, 200, live.text)
    })
    assert.notEqual((await stateOf(c, pdf_id)).shared_by_id, null)
  })
})

test('an id that names no listed import of the order is a 404 and changes nothing', async () => {
  await inOrders(async (c) => {
    const { employee, order } = await world(c)
    const pdf_id = await imported(order.id)
    const unheld = await idsTheOrderDoesNotHold(app, c, order.id)
    const watched = [pdf_id, ...Object.values(unheld)]
    const held = await statesOf(c, watched)

    await as(employee, async () => {
      for (const [what, id] of Object.entries(unheld)) {
        for (const body of [SHARE, UNSHARE]) {
          const res = await sharing(app, order.id, id, body)
          assert.equal(res.status, 404, `${what} ${JSON.stringify(body)}: ${res.text}`)
        }
      }
      const live = await sharing(app, order.id, pdf_id, SHARE)
      assert.equal(live.status, 200, live.text)
    })

    const after = await statesOf(c, watched)
    assert.deepEqual(
      after.filter((row) => row.id !== pdf_id),
      held.filter((row) => row.id !== pdf_id),
      'a refused share changed a row'
    )
    assert.equal(after.find((row) => row.id === pdf_id)?.shared_by_id, employee.id)
  })
})

test('the body is parsed before the id is looked up', async () => {
  await inOrders(async (c) => {
    const { employee, order } = await world(c)
    const unheld = await idsTheOrderDoesNotHold(app, c, order.id)

    await as(employee, async () => {
      for (const id of [unheld.unknown, unheld.replaced, unheld.generated]) {
        const bad = await sharing(app, order.id, id, { shared: 'yes' })
        assert.equal(bad.status, 400, bad.text)
        const good = await sharing(app, order.id, id, SHARE)
        assert.equal(good.status, 404, good.text)
      }
    })
  })
})
