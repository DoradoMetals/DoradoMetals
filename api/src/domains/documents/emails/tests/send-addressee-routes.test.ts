import { test, afterAll, vi } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import request, { type Test } from 'supertest'
import pool from '#pool'
import { mockSessions, restoreSessions, as, asAdmin, anonymous } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aTag, aUser, anAddress, anOrder, anUnknownId } from '#shared/testing/builders/index.ts'
import { anEmployee, assignTo } from '#shared/testing/roles.ts'
import { anImportRow, mailing } from '#shared/testing/document-imports.ts'
import {
  MISSING,
  customerFor,
  heldFor,
  settle,
  someDigits,
  type Holder,
} from '#shared/testing/no-addressee.ts'
import * as fakeMail from '#providers/resend/fake.ts'
import { closeBrowser } from '#documents/pdfs/render/puppeteer.ts'

const work = vi.hoisted(() => ({ rendered: 0, stored: 0, read: 0 }))

vi.mock('#documents/pdfs/serve.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('#documents/pdfs/serve.ts')>()
  const { recall } = await import('#shared/testing/uploaded-files.ts')
  return {
    ...real,
    storedBytes: (row: Parameters<typeof real.storedBytes>[0]) => {
      work.read += 1
      return real.storedBytes(row, async () => {
        const held = recall(row.checksum)
        if (!held) throw new Error(`no uploaded file with checksum ${row.checksum}`)
        return held
      })
    },
  }
})

vi.mock('#documents/pdfs/service.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('#documents/pdfs/service.ts')>()
  return Object.fromEntries(
    Object.entries(real).map(([name, value]) =>
      name.startsWith('generate') && typeof value === 'function'
        ? [
            name,
            (...args: unknown[]) => {
              work.rendered += 1
              return (value as (...rest: unknown[]) => unknown)(...args)
            },
          ]
        : [name, value]
    )
  )
})

vi.mock('#documents/pdfs/store.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('#documents/pdfs/store.ts')>()
  return {
    ...real,
    persistPdf: (...args: Parameters<typeof real.persistPdf>) => {
      work.stored += 1
      return real.persistPdf(...args)
    },
  }
})

const forget = () => {
  work.rendered = 0
  work.stored = 0
  work.read = 0
}

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await closeBrowser()
  await pool.end()
})

const inOrders = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.ORDERS, LOCKS.FULFILLMENTS, LOCKS.ADDRESSES, LOCKS.USERS],
  })

const KIND = 'shipping_instructions'

const aWorld = async (c: PoolClient, who: Holder) => {
  const customer = await customerFor(c, who)
  const employee = await anEmployee(c)
  const colleague = await anEmployee(c)
  const address = await anAddress(c, customer)
  const order = await anOrder(c, customer, { direction: 'purchase' })
    .withLots(1)
    .withAddress(address)
    .withFulfillment('CARRIER DROPOFF')
    .withTotals({ total: 12480.36, base_total: 12730.36, payout_fee: 250 })
  await settle(c, order.id, who)
  await assignTo(c, 'orders.orders', order.id, employee.id)
  const pdf_id = await anImportRow(c, order.id, 'invoice')
  return { customer, employee, colleague, order, pdf_id }
}

type World = Awaited<ReturnType<typeof aWorld>>

type Route = {
  name: string
  send: (w: World, order_id?: string) => Test
  staffOnly: boolean
}

const ROUTES: Route[] = [
  {
    name: 'document',
    staffOnly: true,
    send: (w, id = w.order.id) => request(app).post(`/api/orders/${id}/documents/${KIND}/send`),
  },
  {
    name: 'import',
    staffOnly: true,
    send: (w, id = w.order.id) => mailing(app, id, w.pdf_id),
  },
  {
    name: 'priced',
    staffOnly: false,
    send: (w, id = w.order.id) =>
      request(app).post('/api/emails/purchase_order_priced').send({ order_id: id }),
  },
]

const mailed = () => fakeMail.sent().length

const noEmailText = /has no email|no email|nothing to send to/i

for (const route of ROUTES) {
  for (const who of MISSING) {
    test(`the ${route.name} send answers 422 for an order with ${who} and sends and files nothing`, async () => {
      await inOrders(async (c) => {
        const w = await aWorld(c, who)
        const held = await heldFor(c, w.order.id)
        const sent = mailed()

        const res = await asAdmin(TEST_ACTOR, () => route.send(w))

        assert.equal(res.status, 422, res.text)
        assert.equal(res.body.success, false)
        const message = String(res.body.error?.message)
        assert.ok(
          message.includes(w.order.id) || message.includes(`PO-${w.order.number}`),
          `the message does not name the order: ${message}`
        )
        assert.deepEqual(await heldFor(c, w.order.id), held)
        assert.equal(mailed(), sent, 'the mail transport was called')
      })
    }, 120_000)
  }

  test(`the ${route.name} send answers 422 to the employee the order is assigned to when it has no email`, async () => {
    await inOrders(async (c) => {
      const w = await aWorld(c, 'empty email')
      const sent = mailed()

      const res = await as(w.employee, () => route.send(w))

      assert.equal(res.status, 422, res.text)
      assert.equal(mailed(), sent, 'the mail transport was called')
    })
  }, 120_000)

  test(`the ${route.name} send mails an order with an addressee once and answers 200`, async () => {
    await inOrders(async (c) => {
      const w = await aWorld(c, 'present')
      const sent = mailed()

      const res = await asAdmin(TEST_ACTOR, () => route.send(w))

      assert.equal(res.status, 200, res.text)
      assert.equal(mailed(), sent + 1, 'the transport was not called once')
      const message = fakeMail.sent().at(-1)
      assert.equal(message?.to, w.customer.email)
      if (route.name === 'document') {
        assert.equal(res.body.kind, KIND)
        assert.equal(res.body.imported, false)
      }
      if (route.name === 'import') {
        assert.equal(res.body.pdf_id, w.pdf_id)
        assert.equal(res.body.imported, true)
      }
      if (route.name === 'priced') assert.deepEqual(res.body, { success: true })
    })
  }, 120_000)

  test(`the ${route.name} send answers 404 for an order that does not exist`, async () => {
    await inOrders(async (c) => {
      const w = await aWorld(c, 'present')
      const sent = mailed()

      const res = await asAdmin(TEST_ACTOR, () => route.send(w, anUnknownId()))

      assert.equal(res.status, 404, res.text)
      assert.equal(mailed(), sent)
    })
  })

  test(`the ${route.name} send refuses an employee the order is not assigned to before it reads the email`, async () => {
    await inOrders(async (c) => {
      const w = await aWorld(c, 'empty email')
      const held = await heldFor(c, w.order.id)
      const sent = mailed()

      const res = await as(w.colleague, () => route.send(w))

      assert.equal(res.status, 403, res.text)
      assert.doesNotMatch(res.text, noEmailText)
      assert.deepEqual(await heldFor(c, w.order.id), held)
      assert.equal(mailed(), sent)
    })
  })

  test(`the ${route.name} send refuses a caller with no session before it reads the email`, async () => {
    await inOrders(async (c) => {
      const w = await aWorld(c, 'empty email')
      const sent = mailed()

      const res = await anonymous(() => route.send(w))

      assert.equal(res.status, 401, res.text)
      assert.doesNotMatch(res.text, noEmailText)
      assert.equal(mailed(), sent)
    })
  })

  test(`the ${route.name} send refuses a customer who is not the order's user before it reads the email`, async () => {
    await inOrders(async (c) => {
      const w = await aWorld(c, 'empty email')
      const stranger = await aUser(c)
      const sent = mailed()

      const res = await as(stranger, () => route.send(w))

      assert.equal(res.status, 403, res.text)
      assert.doesNotMatch(res.text, noEmailText)
      assert.equal(mailed(), sent)
    })
  })
}

test("the priced send answers 422 to the order's own customer when the user has no email", async () => {
  await inOrders(async (c) => {
    const w = await aWorld(c, 'empty email')
    const sent = mailed()

    const res = await as(w.customer, () => ROUTES[2]!.send(w))

    assert.equal(res.status, 422, res.text)
    assert.equal(mailed(), sent)
  })
}, 120_000)

test('the three sends give the same answer for one order with no email', async () => {
  await inOrders(async (c) => {
    const w = await aWorld(c, 'empty email')

    const answers = await asAdmin(TEST_ACTOR, async () => {
      const out: { status: number; message: string }[] = []
      for (const route of ROUTES) {
        const res = await route.send(w)
        out.push({ status: res.status, message: String(res.body.error?.message) })
      }
      return out
    })

    assert.deepEqual(
      answers.map((answer) => answer.status),
      [422, 422, 422]
    )
    assert.equal(new Set(answers.map((answer) => answer.message)).size, 1)
  })
}, 120_000)

const BY_DOMAIN = [
  {
    name: 'a local part that is not digits at the placeholder domain',
    email: () => `someone-${aTag()}@phone.dorado.invalid`,
    addressed: false,
  },
  {
    name: 'the placeholder domain in upper case',
    email: () => `${someDigits()}@PHONE.DORADO.INVALID`,
    addressed: false,
  },
  {
    name: 'text before the placeholder domain in its first label',
    email: () => `a-${aTag()}@xphone.dorado.invalid`,
    addressed: true,
  },
  {
    name: 'the placeholder domain inside a longer domain',
    email: () => `a-${aTag()}@phone.dorado.invalid.example.com`,
    addressed: true,
  },
]

for (const variant of BY_DOMAIN) {
  test(`the document send ${variant.addressed ? 'mails' : 'refuses'} an order whose user holds ${variant.name}`, async () => {
    await inOrders(async (c) => {
      const email = variant.email()
      const w = await aWorld(c, { email })
      const sent = mailed()

      const res = await asAdmin(TEST_ACTOR, () => ROUTES[0]!.send(w))

      if (variant.addressed) {
        assert.equal(res.status, 200, res.text)
        assert.equal(mailed(), sent + 1, 'the transport was not called once')
        assert.equal(fakeMail.sent().at(-1)?.to, email)
      } else {
        assert.equal(res.status, 422, res.text)
        assert.equal(mailed(), sent, 'the mail transport was called')
      }
    })
  }, 120_000)
}

for (const who of MISSING) {
  test(`the document send of an order with ${who} renders and stores nothing, and renders and stores once with an addressee`, async () => {
    await inOrders(async (c) => {
      forget()
      const control = await aWorld(c, 'present')
      const sent = await asAdmin(TEST_ACTOR, () => ROUTES[0]!.send(control))
      assert.equal(sent.status, 200, sent.text)
      assert.deepEqual({ rendered: work.rendered, stored: work.stored }, { rendered: 1, stored: 1 })

      forget()
      const w = await aWorld(c, who)
      const res = await asAdmin(TEST_ACTOR, () => ROUTES[0]!.send(w))

      assert.equal(res.status, 422, res.text)
      assert.deepEqual({ rendered: work.rendered, stored: work.stored }, { rendered: 0, stored: 0 })
    })
  }, 120_000)

  test(`the import send of an order with ${who} reads no stored file, and reads one with an addressee`, async () => {
    await inOrders(async (c) => {
      forget()
      const control = await aWorld(c, 'present')
      const sent = await asAdmin(TEST_ACTOR, () => ROUTES[1]!.send(control))
      assert.equal(sent.status, 200, sent.text)
      assert.equal(work.read, 1)

      forget()
      const w = await aWorld(c, who)
      const res = await asAdmin(TEST_ACTOR, () => ROUTES[1]!.send(w))

      assert.equal(res.status, 422, res.text)
      assert.equal(work.read, 0)
    })
  })
}
