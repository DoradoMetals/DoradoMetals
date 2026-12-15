import { test, afterAll, beforeEach, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as, asAdmin, anonymous } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aProduct, aUser, anOrder, anUnknownId } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'
import {
  aFulfillmentOn,
  aPdfBody,
  backdate,
  documentsOf,
  idsTheOrderDoesNotHold,
  importing,
  mailing,
  methodIdOf,
  pdfCount,
  reading,
  sharing,
  stateOf,
  statesOf,
} from '#shared/testing/document-imports.ts'
import type { Message } from '#providers/resend/types.ts'

const mail = vi.hoisted(() => ({
  calls: [] as { order_id: string; label: string; bytes: Buffer; pdf_id: string | null }[],
  messages: [] as { to: string | null | undefined; attachments: { content: unknown }[] }[],
}))

vi.mock('#documents/pdfs/serve.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('#documents/pdfs/serve.ts')>()
  const { recall } = await import('#shared/testing/uploaded-files.ts')
  return {
    ...real,
    storedBytes: (row: Parameters<typeof real.storedBytes>[0]) =>
      real.storedBytes(row, async () => {
        const held = recall(row.checksum)
        if (!held) throw new Error(`no uploaded file with checksum ${row.checksum}`)
        return held
      }),
  }
})

vi.mock('#documents/emails/service.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('#documents/emails/service.ts')>()
  const recorder = {
    sendMail: async (message: Message) => {
      mail.messages.push({ to: message.to, attachments: message.attachments ?? [] })
      return { messageId: 'recorded' }
    },
  }
  return {
    ...real,
    sendDocument: (...args: Parameters<typeof real.sendDocument>) => {
      const [order_id, label, bytes, pdf_id, kind, transport, executor] = args
      mail.calls.push({ order_id, label, bytes: Buffer.from(bytes), pdf_id })
      return real.sendDocument(
        order_id,
        label,
        bytes,
        pdf_id,
        kind,
        transport ?? recorder,
        executor
      )
    },
  }
})

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

beforeEach(() => {
  mail.calls.length = 0
  mail.messages.length = 0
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

const imported = (order_id: string, kind: string, bytes: Buffer) =>
  asAdmin(TEST_ACTOR, async () => {
    const res = await importing(app, order_id, kind, bytes)
    assert.equal(res.status, 201, res.text)
    return res.body as { pdf_id: string; shared_at: string | null; imported: boolean }
  })

const share = (order_id: string, pdf_id: string, shared = true) =>
  asAdmin(TEST_ACTOR, async () => {
    const res = await sharing(app, order_id, pdf_id, { shared })
    assert.equal(res.status, 200, res.text)
  })

const text = (res: { body: unknown }) => Buffer.from(res.body as Buffer).toString()

test('staff read a listed import and get the uploaded bytes exactly', async () => {
  await inOrders(async (c) => {
    const { employee, order } = await world(c)
    const bytes = aPdfBody('invoice')
    const { pdf_id } = await imported(order.id, 'invoice', bytes)

    for (const staff of [employee, await anOwner(c)]) {
      await as(staff, async () => {
        const res = await reading(app, order.id, pdf_id)
        assert.equal(res.status, 200, text(res))
        assert.match(String(res.headers['content-type']), /application\/pdf/)
        assert.ok(Buffer.from(res.body).equals(bytes), 'the bytes differ from the upload')
      })
    }
  })
})

test('the customer reads a shared import and gets the same bytes', async () => {
  await inOrders(async (c) => {
    const { customer, order } = await world(c)
    const bytes = aPdfBody('invoice')
    const { pdf_id } = await imported(order.id, 'invoice', bytes)
    await share(order.id, pdf_id)

    await as(customer, async () => {
      const res = await reading(app, order.id, pdf_id)
      assert.equal(res.status, 200, text(res))
      assert.match(String(res.headers['content-type']), /application\/pdf/)
      assert.ok(Buffer.from(res.body).equals(bytes), 'the bytes differ from the upload')
    })
  })
})

test('the customer reads an internal import as an id the order does not hold, and reads it once shared', async () => {
  await inOrders(async (c) => {
    const { customer, order } = await world(c)
    const bytes = aPdfBody('invoice')
    const { pdf_id } = await imported(order.id, 'invoice', bytes)
    const unheld = await idsTheOrderDoesNotHold(app, c, order.id)

    await as(customer, async () => {
      const unknown = await reading(app, order.id, unheld.unknown)
      assert.equal(unknown.status, 404, text(unknown))
      const internal = await reading(app, order.id, pdf_id)
      assert.equal(internal.status, 404, text(internal))
      assert.equal(text(internal), text(unknown), 'an internal import answers differently')
      assert.equal(internal.headers['content-type'], unknown.headers['content-type'])
      for (const id of [unheld.foreign, unheld.generated, unheld.refiner]) {
        const other = await reading(app, order.id, id)
        assert.equal(other.status, 404, text(other))
      }
    })

    await share(order.id, pdf_id)
    await as(customer, async () => {
      const res = await reading(app, order.id, pdf_id)
      assert.equal(res.status, 200, text(res))
      assert.ok(Buffer.from(res.body).equals(bytes))
    })
    await share(order.id, pdf_id, false)
    await as(customer, async () => {
      const res = await reading(app, order.id, pdf_id)
      assert.equal(res.status, 404, text(res))
    })
  })
})

test('another customer, a visitor and an unassigned employee get the answer of the document guard', async () => {
  await inOrders(async (c) => {
    const { customer, order } = await world(c)
    const stranger = await aUser(c)
    const other = await anEmployee(c)
    const { pdf_id } = await imported(order.id, 'invoice', aPdfBody('invoice'))
    await share(order.id, pdf_id)

    const callers = [
      { who: 'stranger', status: 403, run: <T>(fn: () => Promise<T>) => as(stranger, fn) },
      { who: 'visitor', status: 401, run: <T>(fn: () => Promise<T>) => anonymous(fn) },
      { who: 'unassigned', status: 403, run: <T>(fn: () => Promise<T>) => as(other, fn) },
    ]
    for (const { who, status, run } of callers) {
      await run(async () => {
        const guard = await request(app).get(`/api/orders/${order.id}/documents/invoice`)
        const res = await reading(app, order.id, pdf_id)
        assert.equal(res.status, status, `${who}: ${text(res)}`)
        assert.equal(res.status, guard.status)
        assert.deepEqual(JSON.parse(text(res)), guard.body)
      })
    }

    await as(customer, async () => {
      const res = await reading(app, order.id, pdf_id)
      assert.equal(res.status, 200, text(res))
    })
  })
})

test('a second import of a kind starts internal, and the first id answers 404 on every route', async () => {
  await inOrders(async (c) => {
    const { customer, employee, order } = await world(c)
    const first = await imported(order.id, 'invoice', aPdfBody('first'))
    await share(order.id, first.pdf_id)
    await backdate(c, first.pdf_id)

    const second = await imported(order.id, 'invoice', aPdfBody('second'))
    assert.equal(second.imported, true)
    assert.equal(second.shared_at, null)
    assert.notEqual(second.pdf_id, first.pdf_id)

    await as(employee, async () => {
      const imports = (await documentsOf(app, order.id)).filter((row) => row.imported === true)
      assert.deepEqual(
        imports.map((row) => [row.pdf_id, row.shared_at]),
        [[second.pdf_id, null]]
      )
    })
    assert.equal((await stateOf(c, first.pdf_id)).imported, true, 'the first import was removed')
    await as(customer, async () => {
      const list = await documentsOf(app, order.id)
      assert.ok(!list.some((row) => row.imported === true), 'the customer kept an import')
    })

    const held = await stateOf(c, first.pdf_id)
    await as(employee, async () => {
      for (const body of [{ shared: true }, { shared: false }]) {
        const res = await sharing(app, order.id, first.pdf_id, body)
        assert.equal(res.status, 404, res.text)
      }
      const read = await reading(app, order.id, first.pdf_id)
      assert.equal(read.status, 404, text(read))
      const sent = await mailing(app, order.id, first.pdf_id)
      assert.equal(sent.status, 404, sent.text)
      const live = await reading(app, order.id, second.pdf_id)
      assert.equal(live.status, 200, text(live))
    })
    await as(customer, async () => {
      const read = await reading(app, order.id, first.pdf_id)
      assert.equal(read.status, 404, text(read))
    })
    assert.deepEqual(await stateOf(c, first.pdf_id), held)
    assert.equal(mail.calls.length, 0, 'a replaced import was mailed')
  })
})

test('reading and sending answer 404 for an id that names no listed import of the order', async () => {
  await inOrders(async (c) => {
    const { customer, employee, order } = await world(c)
    const bytes = aPdfBody('invoice')
    const { pdf_id } = await imported(order.id, 'invoice', bytes)
    const unheld = await idsTheOrderDoesNotHold(app, c, order.id)
    await share(order.id, pdf_id)

    await as(employee, async () => {
      for (const [what, id] of Object.entries(unheld)) {
        const read = await reading(app, order.id, id)
        assert.equal(read.status, 404, `${what}: ${text(read)}`)
        const sent = await mailing(app, order.id, id)
        assert.equal(sent.status, 404, `${what}: ${sent.text}`)
      }
      assert.equal(mail.calls.length, 0, 'a refused id was mailed')

      const read = await reading(app, order.id, pdf_id)
      assert.equal(read.status, 200, text(read))
      const sent = await mailing(app, order.id, pdf_id)
      assert.ok([200, 204].includes(sent.status), sent.text)
      assert.equal(mail.calls.length, 1)
    })

    await as(customer, async () => {
      for (const [what, id] of Object.entries(unheld)) {
        const read = await reading(app, order.id, id)
        assert.equal(read.status, 404, `${what}: ${text(read)}`)
      }
      const read = await reading(app, order.id, pdf_id)
      assert.equal(read.status, 200, text(read))
    })
  })
})

test('a malformed id on the read and the send is a 400', async () => {
  await inOrders(async (c) => {
    const { order } = await world(c)
    const { pdf_id } = await imported(order.id, 'invoice', aPdfBody('invoice'))

    await asAdmin(TEST_ACTOR, async () => {
      for (const bad of ['not-a-uuid', '123']) {
        const read = await reading(app, order.id, bad)
        assert.equal(read.status, 400, `${bad}: ${text(read)}`)
        const sent = await mailing(app, order.id, bad)
        assert.equal(sent.status, 400, `${bad}: ${sent.text}`)
      }
      const read = await reading(app, order.id, pdf_id)
      assert.equal(read.status, 200, text(read))
    })
    assert.equal(mail.calls.length, 0)
  })
})

test('staff send an internal import: the customer gets the stored bytes and the share stays empty', async () => {
  await inOrders(async (c) => {
    const { customer, employee, order } = await world(c)
    const bytes = aPdfBody('invoice')
    const { pdf_id } = await imported(order.id, 'invoice', bytes)

    await as(employee, async () => {
      const res = await mailing(app, order.id, pdf_id)
      assert.ok([200, 204].includes(res.status), res.text)
    })

    assert.equal(mail.calls.length, 1)
    assert.equal(mail.calls[0]!.order_id, order.id)
    assert.ok(mail.calls[0]!.bytes.equals(bytes), 'the mail carries other bytes than the upload')
    assert.equal(mail.messages.length, 1)
    assert.equal(mail.messages[0]!.to, customer.email)
    assert.equal(mail.messages[0]!.attachments.length, 1)
    assert.ok(Buffer.from(mail.messages[0]!.attachments[0]!.content as Buffer).equals(bytes))

    const stored = await stateOf(c, pdf_id)
    assert.equal(stored.shared_at, null)
    assert.equal(stored.shared_by_id, null)
    await as(customer, async () => {
      const list = await documentsOf(app, order.id)
      assert.ok(!list.some((row) => row.imported === true), 'sending shared the import')
    })
  })
})

test('the mail of a sent import names the import', async () => {
  await inOrders(async (c) => {
    const { employee, order } = await world(c)
    const { pdf_id } = await imported(order.id, 'invoice', aPdfBody('invoice'))

    await as(employee, async () => {
      const res = await mailing(app, order.id, pdf_id)
      assert.ok([200, 204].includes(res.status), res.text)
    })
    assert.equal(mail.calls.length, 1)
    assert.equal(mail.calls[0]!.pdf_id, pdf_id)
    assert.equal(mail.calls[0]!.label, 'Invoice')
  })
})

test('sending a shared import leaves the share as it was', async () => {
  await inOrders(async (c) => {
    const { employee, order } = await world(c)
    const { pdf_id } = await imported(order.id, 'invoice', aPdfBody('invoice'))
    await as(employee, async () => {
      const shared = await sharing(app, order.id, pdf_id, { shared: true })
      assert.equal(shared.status, 200, shared.text)
    })
    const held = await stateOf(c, pdf_id)
    assert.equal(held.shared_by_id, employee.id)

    await as(employee, async () => {
      const res = await mailing(app, order.id, pdf_id)
      assert.ok([200, 204].includes(res.status), res.text)
    })
    assert.equal(mail.calls.length, 1)
    assert.deepEqual(await stateOf(c, pdf_id), held)
  })
})

test('a customer, a stranger, a visitor and an unassigned employee cannot send an import, and no mail goes out', async () => {
  await inOrders(async (c) => {
    const { customer, employee, order } = await world(c)
    const stranger = await aUser(c)
    const other = await anEmployee(c)
    const { pdf_id } = await imported(order.id, 'invoice', aPdfBody('invoice'))
    await share(order.id, pdf_id)
    const held = await stateOf(c, pdf_id)

    const callers = [
      { who: 'customer', status: 403, run: <T>(fn: () => Promise<T>) => as(customer, fn) },
      { who: 'stranger', status: 403, run: <T>(fn: () => Promise<T>) => as(stranger, fn) },
      { who: 'visitor', status: 401, run: <T>(fn: () => Promise<T>) => anonymous(fn) },
      { who: 'unassigned', status: 403, run: <T>(fn: () => Promise<T>) => as(other, fn) },
    ]
    for (const { who, status, run } of callers) {
      await run(async () => {
        const res = await mailing(app, order.id, pdf_id)
        assert.equal(res.status, status, `${who}: ${res.text}`)
        const unknown = await mailing(app, order.id, anUnknownId())
        assert.equal(unknown.status, status, `${who}: ${unknown.text}`)
      })
    }
    assert.equal(mail.calls.length, 0, 'a refused caller sent mail')
    assert.deepEqual(await stateOf(c, pdf_id), held)

    await as(employee, async () => {
      const res = await mailing(app, order.id, pdf_id)
      assert.ok([200, 204].includes(res.status), res.text)
    })
    assert.equal(mail.calls.length, 1)
  })
})

const aMovedOrder = async (c: PoolClient) => {
  const { customer, employee, order } = await world(c)
  const fulfillment_id = await aFulfillmentOn(
    c,
    order.id,
    await methodIdOf(c, 'CARRIER DROPOFF', 'purchase')
  )
  const bytes = aPdfBody('instructions')
  const { pdf_id } = await imported(order.id, 'shipping_instructions', bytes)
  await share(order.id, pdf_id)
  await asAdmin(TEST_ACTOR, async () => {
    const moved = await request(app)
      .post('/api/fulfillments/set_method')
      .send({ fulfillment_id, method_id: await methodIdOf(c, 'PICKUP', 'purchase') })
    assert.equal(moved.status, 200, moved.text)
    const kinds = (await documentsOf(app, order.id)).filter((row) => row.imported !== true)
    assert.ok(!kinds.some((row) => row.kind === 'shipping_instructions'))
  })
  return { customer, employee, order, pdf_id, bytes }
}

test('an import stays in the staff list and the customer list after its kind leaves the order', async () => {
  await inOrders(async (c) => {
    const { customer, employee, order, pdf_id } = await aMovedOrder(c)

    await as(employee, async () => {
      const row = (await documentsOf(app, order.id)).find((r) => r.pdf_id === pdf_id)
      assert.ok(row, 'the import left the staff list')
      assert.equal(row.imported, true)
      assert.equal(row.kind, 'shipping_instructions')
      assert.equal(row.name, 'Shipping Instructions')
      assert.equal(row.available, true)
    })
    await as(customer, async () => {
      const row = (await documentsOf(app, order.id)).find((r) => r.pdf_id === pdf_id)
      assert.ok(row, 'the import left the customer list')
      assert.equal(row.name, 'Shipping Instructions')
      assert.equal(row.imported, true)
    })
  })
})

test('staff and the customer read an import after its kind leaves the order', async () => {
  await inOrders(async (c) => {
    const { customer, employee, order, pdf_id, bytes } = await aMovedOrder(c)

    for (const who of [employee, customer]) {
      await as(who, async () => {
        const res = await reading(app, order.id, pdf_id)
        assert.equal(res.status, 200, text(res))
        assert.ok(Buffer.from(res.body).equals(bytes))
      })
    }
  })
})

test('staff stop and resume sharing an import after its kind leaves the order', async () => {
  await inOrders(async (c) => {
    const { customer, employee, order, pdf_id } = await aMovedOrder(c)

    await as(employee, async () => {
      const stopped = await sharing(app, order.id, pdf_id, { shared: false })
      assert.equal(stopped.status, 200, stopped.text)
      assert.equal(stopped.body.shared_at, null)
      assert.equal(stopped.body.pdf_id, pdf_id)
    })
    await as(customer, async () => {
      const list = await documentsOf(app, order.id)
      assert.ok(!list.some((row) => row.imported === true))
    })
    await as(employee, async () => {
      const resumed = await sharing(app, order.id, pdf_id, { shared: true })
      assert.equal(resumed.status, 200, resumed.text)
      assert.equal(resumed.body.shared_by_id, employee.id)
    })
  })
})

test('an internal import is withheld from the customer after its kind leaves the order', async () => {
  await inOrders(async (c) => {
    const { customer, employee, order, pdf_id, bytes } = await aMovedOrder(c)

    await as(employee, async () => {
      const stopped = await sharing(app, order.id, pdf_id, { shared: false })
      assert.equal(stopped.status, 200, stopped.text)
      const read = await reading(app, order.id, pdf_id)
      assert.equal(read.status, 200, text(read))
      assert.ok(Buffer.from(read.body).equals(bytes))
    })
    await as(customer, async () => {
      const refused = await reading(app, order.id, pdf_id)
      assert.equal(refused.status, 404, text(refused))
      const unknown = await reading(app, order.id, anUnknownId())
      assert.equal(text(refused), text(unknown))
    })
  })
})

test('staff send an import after its kind leaves the order', async () => {
  await inOrders(async (c) => {
    const { customer, employee, order, pdf_id, bytes } = await aMovedOrder(c)

    await as(employee, async () => {
      const res = await mailing(app, order.id, pdf_id)
      assert.equal(res.status, 200, res.text)
    })
    assert.equal(mail.calls.length, 1)
    assert.ok(mail.calls[0]!.bytes.equals(bytes))
    assert.equal(mail.messages[0]!.to, customer.email)
  })
})

test('a new import of a kind that left the order is refused and stores nothing', async () => {
  await inOrders(async (c) => {
    const { order } = await aMovedOrder(c)
    const before = await pdfCount(c, order.id)

    await asAdmin(TEST_ACTOR, async () => {
      const res = await importing(app, order.id, 'shipping_instructions', aPdfBody('again'))
      assert.equal(res.status, 404, res.text)
    })
    assert.equal(await pdfCount(c, order.id), before)
  })
})

test('a sale order lists a shared invoice import for the customer, who reads it, and keeps an internal one back', async () => {
  await inOrders(async (c) => {
    const buyer = await aUser(c)
    const product = await aProduct(c)
    const first = await anOrder(c, buyer, { direction: 'sale' }).withBullion(product, 1)
    const second = await anOrder(c, buyer, { direction: 'sale' }).withBullion(product, 1)
    const sharedBytes = aPdfBody('shared sale invoice')
    const internalBytes = aPdfBody('internal sale invoice')
    const sharedImport = await imported(first.id, 'sales_order_invoice', sharedBytes)
    const internalImport = await imported(second.id, 'sales_order_invoice', internalBytes)
    await share(first.id, sharedImport.pdf_id)

    await as(buyer, async () => {
      const listed = (await documentsOf(app, first.id)).filter((row) => row.imported === true)
      assert.deepEqual(
        listed.map((row) => [row.kind, row.pdf_id]),
        [['sales_order_invoice', sharedImport.pdf_id]]
      )
      const read = await reading(app, first.id, sharedImport.pdf_id)
      assert.equal(read.status, 200, text(read))
      assert.ok(Buffer.from(read.body).equals(sharedBytes))

      const held = (await documentsOf(app, second.id)).filter((row) => row.imported === true)
      assert.deepEqual(held, [])
      const refused = await reading(app, second.id, internalImport.pdf_id)
      assert.equal(refused.status, 404, text(refused))
    })

    await asAdmin(TEST_ACTOR, async () => {
      const listed = (await documentsOf(app, second.id)).filter((row) => row.imported === true)
      assert.deepEqual(
        listed.map((row) => row.pdf_id),
        [internalImport.pdf_id]
      )
      const read = await reading(app, second.id, internalImport.pdf_id)
      assert.equal(read.status, 200, text(read))
      assert.ok(Buffer.from(read.body).equals(internalBytes))
    })
  })
})

test('the id of an import under another order of the same customer answers 404 and changes nothing', async () => {
  await inOrders(async (c) => {
    const customer = await aUser(c)
    const first = await anOrder(c, customer, { direction: 'purchase' }).withLots(1)
    const second = await anOrder(c, customer, { direction: 'purchase' }).withLots(1)
    const sharedImport = await imported(first.id, 'invoice', aPdfBody('first'))
    const internalImport = await imported(second.id, 'invoice', aPdfBody('second'))
    await share(first.id, sharedImport.pdf_id)
    const held = await statesOf(c, [sharedImport.pdf_id, internalImport.pdf_id])

    const crossed = [
      { under: second.id, id: sharedImport.pdf_id },
      { under: first.id, id: internalImport.pdf_id },
    ]
    for (const { under, id } of crossed) {
      await asAdmin(TEST_ACTOR, async () => {
        for (const body of [{ shared: true }, { shared: false }]) {
          const res = await sharing(app, under, id, body)
          assert.equal(res.status, 404, `${JSON.stringify(body)}: ${res.text}`)
        }
        const read = await reading(app, under, id)
        assert.equal(read.status, 404, text(read))
        const sent = await mailing(app, under, id)
        assert.equal(sent.status, 404, sent.text)
      })
      await as(customer, async () => {
        const read = await reading(app, under, id)
        assert.equal(read.status, 404, text(read))
      })
    }

    assert.deepEqual(await statesOf(c, [sharedImport.pdf_id, internalImport.pdf_id]), held)
    assert.equal(mail.calls.length, 0, 'a crossed id was mailed')
    await as(customer, async () => {
      const own = await reading(app, first.id, sharedImport.pdf_id)
      assert.equal(own.status, 200, text(own))
    })
  })
})
