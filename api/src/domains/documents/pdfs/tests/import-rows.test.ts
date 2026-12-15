import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aProduct, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { anEmployee } from '#shared/testing/roles.ts'
import {
  CUSTOMER_KEYS,
  STAFF_KEYS,
  aPdfBody,
  backdate,
  documentsOf,
  importing,
  keysOf,
  kindOrder,
  pdfCount,
  sharing,
  stateOf,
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

test('a staff import of a listed kind answers with its own row and lists it after the kind rows', async () => {
  await inOrders(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)
    const body = aPdfBody('invoice')

    await asAdmin(TEST_ACTOR, async () => {
      const before = await documentsOf(app, order.id)
      const held = await pdfCount(c, order.id)

      const res = await importing(app, order.id, 'invoice', body)
      assert.equal(res.status, 201, res.text)
      assert.equal(res.body.imported, true)
      assert.equal(res.body.shared_at, null)
      assert.equal(res.body.shared_by_id, null)
      assert.equal(res.body.kind, 'invoice')
      assert.equal(res.body.name, 'Invoice')
      assert.equal(res.body.size_bytes, body.length)
      assert.equal(res.body.created_by_id, TEST_ACTOR.id)
      assert.equal(res.body.available, true)
      assert.ok(res.body.pdf_id, 'the import answered with no id')
      assert.deepEqual(keysOf(res.body), STAFF_KEYS)

      const stored = await stateOf(c, res.body.pdf_id)
      assert.equal(stored.imported, true)
      assert.equal(stored.order_id, order.id)
      assert.equal(stored.shared_at, null)
      assert.equal(await pdfCount(c, order.id), held + 1)

      const after = await documentsOf(app, order.id)
      assert.equal(after.length, before.length + 1)
      assert.deepEqual(after.slice(0, before.length), before, 'the kind rows changed')
      assert.deepEqual(after.at(-1), res.body)
    })
  })
})

test('the staff list gives every row every key, a generated row and an import alike', async () => {
  await inOrders(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)

    await asAdmin(TEST_ACTOR, async () => {
      const res = await importing(app, order.id, 'shipping_instructions', aPdfBody('keys'))
      assert.equal(res.status, 201, res.text)

      const list = await documentsOf(app, order.id)
      for (const row of list) {
        assert.deepEqual(keysOf(row), STAFF_KEYS, `${row.kind} row`)
      }
      const generated = list.filter((row) => row.imported === false)
      assert.equal(generated.length, list.length - 1)
      for (const row of generated) {
        assert.equal(row.shared_at, null, `${row.kind} row`)
        assert.equal(row.shared_by_id, null, `${row.kind} row`)
      }
      const imports = list.filter((row) => row.imported === true)
      assert.equal(imports.length, 1)
      assert.equal(imports[0]!.pdf_id, res.body.pdf_id)
      assert.deepEqual(
        list.map((row) => row.imported),
        [...generated.map(() => false), true],
        'the import row does not come after the kind rows'
      )
    })
  })
})

test('an import of a kind the order does not list answers 404 and stores nothing', async () => {
  await inOrders(async (c) => {
    const buyer = await aUser(c)
    const purchase = await anOrder(c, buyer, { direction: 'purchase' }).withLots(1)
    const sale = await anOrder(c, buyer, { direction: 'sale' }).withBullion(await aProduct(c), 1)

    await asAdmin(TEST_ACTOR, async () => {
      for (const kind of [
        'settlement',
        'lot_manifest',
        'rate_sheet',
        'lead_document',
        'pickup_manifest',
        'sales_order_invoice',
      ]) {
        const before = await pdfCount(c, purchase.id)
        const res = await importing(app, purchase.id, kind, aPdfBody(kind))
        assert.equal(res.status, 404, `${kind}: ${res.text}`)
        assert.equal(await pdfCount(c, purchase.id), before, `${kind} stored a row`)
      }

      const before = await pdfCount(c, sale.id)
      const res = await importing(app, sale.id, 'invoice', aPdfBody('invoice'))
      assert.equal(res.status, 404, res.text)
      assert.equal(await pdfCount(c, sale.id), before, 'a sale stored an invoice it does not list')
    })
  })
})

test('an import of an unknown kind is a 400 and one with no file stores nothing', async () => {
  await inOrders(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)

    await asAdmin(TEST_ACTOR, async () => {
      const before = await pdfCount(c, order.id)
      const unknown = await importing(app, order.id, 'not_a_kind', aPdfBody('unknown'))
      assert.equal(unknown.status, 400, unknown.text)
      const empty = await request(app)
        .post(`/api/orders/${order.id}/documents/invoice`)
        .set('content-type', 'multipart/form-data; boundary=Z')
        .send('--Z--\r\n')
      assert.equal(empty.status, 422, empty.text)
      assert.equal(await pdfCount(c, order.id), before)
    })
  })
})

test('the customer list holds the generated rows only, with no staff-only key on any row', async () => {
  await inOrders(async (c) => {
    const customer = await aUser(c)
    const order = await anOrder(c, customer, { direction: 'purchase' }).withLots(1)

    const staff = await asAdmin(TEST_ACTOR, async () => {
      const res = await importing(app, order.id, 'invoice', aPdfBody('internal'))
      assert.equal(res.status, 201, res.text)
      return { import_id: res.body.pdf_id as string, list: await documentsOf(app, order.id) }
    })

    const imports = staff.list.filter((row) => row.imported === true)
    assert.equal(imports.length, 1, 'the staff list holds no import row')
    assert.equal(imports[0]!.pdf_id, staff.import_id)
    assert.deepEqual(keysOf(imports[0]!), STAFF_KEYS)

    await as(customer, async () => {
      const list = await documentsOf(app, order.id)
      assert.equal(list.length, staff.list.length - 1, 'the customer was listed the import')
      for (const row of list) {
        assert.deepEqual(keysOf(row), CUSTOMER_KEYS, `${row.kind} row`)
        assert.equal(row.imported, false, `${row.kind} row`)
        assert.notEqual(row.pdf_id, staff.import_id)
        for (const key of ['created_by_id', 'shared_at', 'shared_by_id']) {
          assert.ok(!Object.hasOwn(row, key), `${row.kind} row carries ${key}`)
        }
      }
      assert.deepEqual(
        list.map((row) => row.kind),
        staff.list.filter((row) => row.imported === false).map((row) => row.kind)
      )
    })
  })
})

test('only the newest import of a kind is listed, and the older file stays stored', async () => {
  await inOrders(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)

    await asAdmin(TEST_ACTOR, async () => {
      const first = await importing(app, order.id, 'invoice', aPdfBody('first'))
      assert.equal(first.status, 201, first.text)
      await backdate(c, first.body.pdf_id)
      const second = await importing(app, order.id, 'invoice', aPdfBody('second'))
      assert.equal(second.status, 201, second.text)

      const imports = (await documentsOf(app, order.id)).filter((row) => row.imported === true)
      assert.deepEqual(
        imports.map((row) => row.pdf_id),
        [second.body.pdf_id]
      )
      assert.notEqual(first.body.pdf_id, second.body.pdf_id)

      const { rows } = await c.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM media.pdfs
          WHERE order_id = $1 AND kind = 'invoice' AND imported`,
        [order.id]
      )
      assert.equal(rows[0]!.n, 2, 'the older import was not kept')
    })
  })
})

test('imports of two kinds are listed side by side, each named for its kind', async () => {
  await inOrders(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)

    await asAdmin(TEST_ACTOR, async () => {
      const invoice = await importing(app, order.id, 'invoice', aPdfBody('invoice'))
      const instructions = await importing(
        app,
        order.id,
        'shipping_instructions',
        aPdfBody('instructions')
      )
      assert.equal(invoice.status, 201, invoice.text)
      assert.equal(instructions.status, 201, instructions.text)

      const imports = (await documentsOf(app, order.id)).filter((row) => row.imported === true)
      assert.equal(imports.length, 2)
      const byKind = Object.fromEntries(imports.map((row) => [row.kind, row]))
      assert.equal(byKind.invoice?.name, 'Invoice')
      assert.equal(byKind.invoice?.pdf_id, invoice.body.pdf_id)
      assert.equal(byKind.shipping_instructions?.name, 'Shipping Instructions')
      assert.equal(byKind.shipping_instructions?.pdf_id, instructions.body.pdf_id)
    })
  })
})

test('a sale order lists an import of its own invoice kind, for staff only until shared', async () => {
  await inOrders(async (c) => {
    const buyer = await aUser(c)
    const order = await anOrder(c, buyer, { direction: 'sale' }).withBullion(await aProduct(c), 1)

    const staff = await asAdmin(TEST_ACTOR, async () => {
      const res = await importing(app, order.id, 'sales_order_invoice', aPdfBody('sale'))
      assert.equal(res.status, 201, res.text)
      assert.equal(res.body.imported, true)
      assert.equal(res.body.name, 'Sales Invoice')
      const list = await documentsOf(app, order.id)
      assert.deepEqual(
        list.map((row) => [row.kind, row.imported]),
        [
          ['sales_order_invoice', false],
          ['packing_list', false],
          ['sales_order_invoice', true],
        ]
      )
      return list
    })

    await as(buyer, async () => {
      const list = await documentsOf(app, order.id)
      assert.deepEqual(
        list.map((row) => [row.kind, row.imported]),
        staff.filter((row) => row.imported === false).map((row) => [row.kind, row.imported])
      )
    })
  })
})

test('a customer and an unassigned employee cannot import, and nothing is stored', async () => {
  await inOrders(async (c) => {
    const customer = await aUser(c)
    const other = await anEmployee(c)
    const order = await anOrder(c, customer, { direction: 'purchase' }).withLots(1)
    const before = await pdfCount(c, order.id)

    await as(customer, async () => {
      const res = await importing(app, order.id, 'invoice', aPdfBody('customer'))
      assert.equal(res.status, 403, res.text)
    })
    await as(other, async () => {
      const res = await importing(app, order.id, 'invoice', aPdfBody('other'))
      assert.equal(res.status, 403, res.text)
    })
    assert.equal(await pdfCount(c, order.id), before)

    await asAdmin(TEST_ACTOR, async () => {
      const res = await importing(app, order.id, 'invoice', aPdfBody('owner'))
      assert.equal(res.status, 201, res.text)
    })
    assert.equal(await pdfCount(c, order.id), before + 1)
  })
})

test('the import rows follow the kind rows in kind order', async () => {
  await inOrders(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)
    const kinds = await kindOrder(c)
    assert.ok(kinds.indexOf('packing_list') < kinds.indexOf('invoice'))

    await asAdmin(TEST_ACTOR, async () => {
      for (const kind of ['assay_results', 'invoice', 'shipping_instructions', 'packing_list']) {
        const res = await importing(app, order.id, kind, aPdfBody(kind))
        assert.equal(res.status, 201, res.text)
      }
      const list = await documentsOf(app, order.id)
      const imports = list.filter((row) => row.imported === true).map((row) => row.kind)
      assert.deepEqual(
        imports,
        kinds.filter((kind) => imports.includes(kind))
      )
      assert.equal(imports.length, 4)
      assert.equal(
        list.findIndex((row) => row.imported === true),
        list.filter((row) => row.imported !== true).length,
        'an import row sits among the kind rows'
      )
    })
  })
})

test('the customer list holds the shared import of two and not the internal one', async () => {
  await inOrders(async (c) => {
    const customer = await aUser(c)
    const order = await anOrder(c, customer, { direction: 'purchase' }).withLots(1)

    const ids = await asAdmin(TEST_ACTOR, async () => {
      const invoice = await importing(app, order.id, 'invoice', aPdfBody('invoice'))
      const instructions = await importing(
        app,
        order.id,
        'shipping_instructions',
        aPdfBody('instructions')
      )
      assert.equal(invoice.status, 201, invoice.text)
      assert.equal(instructions.status, 201, instructions.text)
      const shared = await sharing(app, order.id, instructions.body.pdf_id, { shared: true })
      assert.equal(shared.status, 200, shared.text)
      return { invoice: invoice.body.pdf_id, instructions: instructions.body.pdf_id }
    })

    await asAdmin(TEST_ACTOR, async () => {
      const imports = (await documentsOf(app, order.id)).filter((row) => row.imported === true)
      assert.deepEqual(
        imports.map((row) => row.pdf_id),
        [ids.invoice, ids.instructions]
      )
    })
    await as(customer, async () => {
      const imports = (await documentsOf(app, order.id)).filter((row) => row.imported === true)
      assert.deepEqual(
        imports.map((row) => [row.kind, row.pdf_id]),
        [['shipping_instructions', ids.instructions]]
      )
      assert.deepEqual(keysOf(imports[0]!), CUSTOMER_KEYS)
    })
  })
})
