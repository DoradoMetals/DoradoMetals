import { test, afterAll, afterEach, vi } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { recordStatements } from '#shared/testing/statement-log.ts'
import { runWithActor } from '#shared/http/actor.ts'
import { statusOfDomainError } from '#shared/errors.ts'
import { answers, fedexStub, labelBody, ratesBody, refuses } from '#shared/testing/fedex-stub.ts'
import type { FedexStub } from '#shared/testing/fedex-stub.ts'
import {
  aParcelToLabel,
  chargeOf,
  fulfillmentRowOf,
  pickupsOf,
  setFulfillmentStatus,
  shipmentRowOf,
  statusOf,
} from '#shared/testing/parcel-to-label.ts'
import * as labels from '#logistics/shipping/labels.ts'
import * as shipments from '#logistics/shipping/shipments/service.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

let stub: FedexStub | null = null
const carrier = (options: Parameters<typeof fedexStub>[0] = {}) => (stub = fedexStub(options))

afterEach(() => {
  stub?.stop()
  stub = null
})

const OPTS = {
  actor: TEST_ACTOR.id,
  lock: [LOCKS.ORDERS, LOCKS.ADDRESSES, LOCKS.USERS, LOCKS.FULFILLMENTS],
}
const FIRST = '794600000301'
const SECOND = '794600000302'
const THIRD = '794600000303'

const SETS_NUMBER = (sql: string) =>
  /UPDATE\s+shipping\.shipments\s+SET[\s\S]*\btracking_number\s*=\s*\$\d/i.test(sql)

const buyRoute = async (id: string) =>
  await request(app).post(`/api/shipments/${id}/label`).send({})
const releaseRoute = async (id: string) =>
  await request(app).post(`/api/shipments/${id}/label/release`).send()

const cancelledLabelsOf = async (c: PoolClient, shipment_id: string) =>
  (
    await c.query(`SELECT tracking_number FROM shipping.cancelled_labels WHERE shipment_id = $1`, [
      shipment_id,
    ])
  ).rows

const fileOf = async (c: PoolClient, shipment_id: string) =>
  Buffer.from((await shipmentRowOf(c, shipment_id)).label ?? '').toString()

const voidedNumbers = (bought: FedexStub) =>
  bought.requests.cancel.map((body) => JSON.stringify(body))

const SETTLES = [
  ['the carrier confirms the void', undefined],
  ['the void fails', refuses(503, 'the void is unavailable')],
] as const

for (const [what, cancel] of SETTLES) {
  test(`buyLabel, when staff released the claim and the label comes back, records nothing and voids it once; ${what}`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c)
        const seen: { released?: number; left?: Record<string, unknown> } = {}
        const bought = carrier({
          replies: {
            label: [
              answers(labelBody(FIRST, 'FILE-FIRST')),
              answers(labelBody(SECOND, 'FILE-SECOND')),
            ],
            ...(cancel ? { cancel } : {}),
          },
          onCall: async (stage, at) => {
            if (stage !== 'label' || at !== 1) return
            seen.released = (await releaseRoute(parcel.shipment_id)).status
            seen.left = await shipmentRowOf(c, parcel.shipment_id)
          },
        })
        const charge = await chargeOf(c, parcel.order_id)

        await asAdmin(parcel.staff, async () => {
          const first = await buyRoute(parcel.shipment_id)

          if (cancel) assert.ok(first.status >= 500, `answered ${first.status}: ${first.text}`)
          else assert.equal(first.status, 409, first.text)
        })

        assert.equal(seen.released, 200)
        assert.equal(bought.calls.cancel, 1, 'the label was not voided once')
        assert.ok(voidedNumbers(bought)[0]!.includes(FIRST), 'the void named another label')
        const row = await shipmentRowOf(c, parcel.shipment_id)
        assert.ok(seen.left, 'the release was not sent')
        assert.deepEqual(row, seen.left, 'the buy changed what the release left')
        assert.deepEqual(
          [row.shipping_status, row.tracking_number, row.label, row.cost],
          [null, null, null, null]
        )
        assert.deepEqual(await chargeOf(c, parcel.order_id), charge)
        assert.deepEqual(await cancelledLabelsOf(c, parcel.shipment_id), [])

        if (cancel) return
        await asAdmin(parcel.staff, async () => {
          const again = await buyRoute(parcel.shipment_id)
          assert.equal(again.status, 200, again.text)
        })
        assert.equal((await shipmentRowOf(c, parcel.shipment_id)).tracking_number, SECOND)
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })

  test(`buyReturnLabel, when staff released the claim and the label comes back, records nothing and voids it once; ${what}`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c, { direction: 'Return' })
        const seen: { released?: number; left?: Record<string, unknown> } = {}
        const bought = carrier({
          replies: {
            label: [
              answers(labelBody(FIRST, 'FILE-FIRST')),
              answers(labelBody(SECOND, 'FILE-SECOND')),
            ],
            ...(cancel ? { cancel } : {}),
          },
          onCall: async (stage, at) => {
            if (stage !== 'label' || at !== 1) return
            seen.released = (await releaseRoute(parcel.shipment_id)).status
            seen.left = await shipmentRowOf(c, parcel.shipment_id)
          },
        })
        const buy = () =>
          runWithActor(parcel.staff.id, () => labels.buyReturnLabel(parcel.shipment_id))

        await asAdmin(parcel.staff, async () => {
          await assert.rejects(buy(), (err: unknown) =>
            cancel ? statusOfDomainError(err) === null : statusOfDomainError(err) === 409
          )
        })

        assert.equal(seen.released, 200)
        assert.equal(bought.calls.cancel, 1, 'the label was not voided once')
        assert.ok(voidedNumbers(bought)[0]!.includes(FIRST), 'the void named another label')
        const row = await shipmentRowOf(c, parcel.shipment_id)
        assert.ok(seen.left, 'the release was not sent')
        assert.deepEqual(row, seen.left, 'the buy changed what the release left')
        assert.deepEqual([row.shipping_status, row.tracking_number, row.label], [null, null, null])
        assert.deepEqual(await cancelledLabelsOf(c, parcel.shipment_id), [])

        if (cancel) return
        await buy()
        assert.equal((await shipmentRowOf(c, parcel.shipment_id)).tracking_number, SECOND)
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

test('a label returned for a claim that staff released and another buy took and recorded is voided and the shipment keeps the other label', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      const log: string[] = []
      const seen: { released?: number; other?: { status: number; text: string } } = {}
      const bought = carrier({
        replies: {
          rates: [
            answers(ratesBody(parcel.service_code, 11)),
            answers(ratesBody(parcel.service_code, 22)),
          ],
          label: [
            answers(labelBody(FIRST, 'FILE-FIRST')),
            answers(labelBody(SECOND, 'FILE-SECOND')),
          ],
        },
        onCall: async (stage, at) => {
          if (stage !== 'label' || at !== 1) return
          seen.released = (await releaseRoute(parcel.shipment_id)).status
          seen.other = await buyRoute(parcel.shipment_id)
        },
      })
      const stop = recordStatements(log)
      try {
        await asAdmin(parcel.staff, async () => {
          const first = await buyRoute(parcel.shipment_id)
          assert.equal(first.status, 409, first.text)
        })
      } finally {
        stop()
      }

      assert.equal(seen.released, 200)
      assert.equal(seen.other?.status, 200, seen.other?.text)
      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual(
        [row.tracking_number, row.shipping_status, Number(row.cost)],
        [SECOND, 'Label Created', 22]
      )
      assert.equal(await fileOf(c, parcel.shipment_id), 'FILE-SECOND')
      assert.deepEqual(await chargeOf(c, parcel.order_id), [
        { shipping: 22, shipping_service: parcel.service_code },
      ])
      assert.equal(bought.calls.cancel, 1, 'the label was not voided once')
      assert.ok(voidedNumbers(bought)[0]!.includes(FIRST), 'the void named another label')
      assert.ok(!voidedNumbers(bought)[0]!.includes(SECOND), 'the void named the recorded label')
      assert.deepEqual(await cancelledLabelsOf(c, parcel.shipment_id), [])
      const numbers = log.filter(SETS_NUMBER)
      assert.ok(numbers.length >= 1, 'no statement wrote a number')
      for (const sql of numbers) assert.match(sql, /\btracking_number\s+IS\s+NULL\b/i)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a label returned for a claim that was released, taken, released and taken again is voided and the shipment keeps the last label', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      const log: string[] = []
      let opened!: () => void
      const gate = new Promise<void>((resolve) => {
        opened = resolve
      })
      let arrived!: () => void
      const reachedSecond = new Promise<void>((resolve) => {
        arrived = resolve
      })
      const seen: {
        released?: number
        second?: Promise<{ status: number; text: string }>
      } = {}
      const bought = carrier({
        replies: {
          rates: [
            answers(ratesBody(parcel.service_code, 5)),
            answers(ratesBody(parcel.service_code, 6)),
            answers(ratesBody(parcel.service_code, 7)),
          ],
          label: [
            refuses(422, 'The recipient address cannot be used.'),
            answers(labelBody(SECOND, 'FILE-SECOND')),
            answers(labelBody(THIRD, 'FILE-THIRD')),
          ],
        },
        onCall: async (stage, at) => {
          if (stage !== 'label') return
          if (at === 1) {
            seen.released = (await releaseRoute(parcel.shipment_id)).status
            seen.second = buyRoute(parcel.shipment_id)
            await Promise.race([reachedSecond, seen.second])
          } else if (at === 2) {
            arrived()
            await gate
          }
        },
      })
      const stop = recordStatements(log)
      try {
        await asAdmin(parcel.staff, async () => {
          const first = await buyRoute(parcel.shipment_id)
          assert.equal(first.status, 422, first.text)
          const third = await buyRoute(parcel.shipment_id)
          assert.equal(third.status, 200, third.text)
          opened()
          const second = await seen.second
          assert.equal(second?.status, 409, second?.text)
        })
      } finally {
        stop()
        opened()
        await seen.second?.catch(() => {})
      }

      assert.equal(seen.released, 200)
      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual(
        [row.tracking_number, row.shipping_status, Number(row.cost)],
        [THIRD, 'Label Created', 7]
      )
      assert.equal(await fileOf(c, parcel.shipment_id), 'FILE-THIRD')
      assert.deepEqual(await chargeOf(c, parcel.order_id), [
        { shipping: 7, shipping_service: parcel.service_code },
      ])
      assert.equal(bought.calls.cancel, 1, 'the second label was not voided once')
      assert.ok(voidedNumbers(bought)[0]!.includes(SECOND), 'the void named another label')
      assert.deepEqual(await cancelledLabelsOf(c, parcel.shipment_id), [])
      const numbers = log.filter(SETS_NUMBER)
      assert.ok(numbers.length >= 1, 'no statement wrote a number')
      for (const sql of numbers) assert.match(sql, /\btracking_number\s+IS\s+NULL\b/i)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

for (const [name, direction] of [
  ['buyLabel', 'Inbound'],
  ['buyReturnLabel', 'Return'],
] as const) {
  test(`the record of ${name} is one statement that holds the claim condition and the write`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c, { direction })
        carrier({ tracking: FIRST })
        const log: string[] = []
        const values: unknown[][] = []
        const stop = recordStatements(log, [], values)
        try {
          await runWithActor(parcel.staff.id, () =>
            direction === 'Inbound'
              ? labels.buyLabel(parcel.shipment_id)
              : labels.buyReturnLabel(parcel.shipment_id)
          )
        } finally {
          stop()
        }

        const writes = log.flatMap((sql, at) =>
          SETS_NUMBER(sql) ? [{ sql, params: values[at] ?? [] }] : []
        )
        assert.equal(writes.length, 1, `${writes.length} statements wrote a number`)
        const { sql, params } = writes[0]!
        assert.match(sql, /\btracking_number\s+IS\s+NULL\b/i)
        assert.ok(
          /Label Pending/.test(sql) || params.includes('Label Pending'),
          'the write does not name the status Label Pending'
        )
        assert.equal(await statusOf(c, parcel.shipment_id), 'Label Created')
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

for (const [name, direction] of [
  ['buyLabel', 'Inbound'],
  ['buyReturnLabel', 'Return'],
] as const) {
  test(`${name}, when the record writes no row, leaves the fulfillment row of the shipment as it was`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c, { direction })
        await setFulfillmentStatus(c, parcel.shipment_id, 'DROPPED_OFF')
        const before = await fulfillmentRowOf(c, parcel.shipment_id)
        assert.equal(
          before.status,
          'DROPPED_OFF',
          'fixture: the status is the one a write would change'
        )
        carrier({
          replies: { label: answers(labelBody(FIRST, 'FILE-FIRST')) },
          onCall: async (stage, at) => {
            if (stage === 'label' && at === 1) await releaseRoute(parcel.shipment_id)
          },
        })

        await asAdmin(parcel.staff, async () => {
          await assert.rejects(
            runWithActor(parcel.staff.id, () =>
              direction === 'Inbound'
                ? labels.buyLabel(parcel.shipment_id)
                : labels.buyReturnLabel(parcel.shipment_id)
            ),
            (err: unknown) => statusOfDomainError(err) === 409
          )
        })

        assert.deepEqual(await fulfillmentRowOf(c, parcel.shipment_id), before)
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

test('the claim a second buy took while the void of a lost label was out is not released by the first buy answering 409', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      let opened!: () => void
      const gate = new Promise<void>((resolve) => {
        opened = resolve
      })
      let arrived!: () => void
      const reachedSecond = new Promise<void>((resolve) => {
        arrived = resolve
      })
      const seen: { second?: Promise<{ status: number; text: string }> } = {}
      const bought = carrier({
        replies: {
          label: [
            answers(labelBody(FIRST, 'FILE-FIRST')),
            answers(labelBody(SECOND, 'FILE-SECOND')),
          ],
        },
        onCall: async (stage, at) => {
          if (stage === 'label' && at === 1) await releaseRoute(parcel.shipment_id)
          if (stage === 'label' && at === 2) {
            arrived()
            await gate
          }
          if (stage === 'cancel' && at === 1) {
            seen.second = buyRoute(parcel.shipment_id)
            await Promise.race([reachedSecond, seen.second])
          }
        },
      })

      try {
        await asAdmin(parcel.staff, async () => {
          const first = await buyRoute(parcel.shipment_id)
          assert.equal(first.status, 409, first.text)

          const row = await shipmentRowOf(c, parcel.shipment_id)
          assert.deepEqual([row.shipping_status, row.tracking_number], ['Label Pending', null])
          assert.equal(bought.calls.label, 2, 'the second buy did not reach the purchase call')

          opened()
          const second = await seen.second
          assert.equal(second?.status, 200, second?.text)
        })
      } finally {
        opened()
        await seen.second?.catch(() => {})
      }

      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual([row.tracking_number, row.shipping_status], [SECOND, 'Label Created'])
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a record that writes no row on a Carrier Pickup shipment books no pickup and writes no pickup row', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c, { handoff: 'Carrier Pickup' })
      const bought = carrier({
        replies: { label: answers(labelBody(FIRST, 'FILE-FIRST')) },
        onCall: async (stage, at) => {
          if (stage === 'label' && at === 1) await releaseRoute(parcel.shipment_id)
        },
      })

      await asAdmin(parcel.staff, async () => {
        const first = await buyRoute(parcel.shipment_id)
        assert.equal(first.status, 409, first.text)
      })

      assert.equal(bought.calls.label, 1)
      assert.equal(bought.calls.pickup, 0, 'a pickup was asked for')
      assert.deepEqual(await pickupsOf(c, parcel.shipment_id), [])
      assert.equal(await statusOf(c, parcel.shipment_id), null)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('the claim a second buy took as the record wrote no row, before the label was voided, is not released by the first buy answering 409', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      let opened!: () => void
      const gate = new Promise<void>((resolve) => {
        opened = resolve
      })
      let arrived!: () => void
      const reachedSecond = new Promise<void>((resolve) => {
        arrived = resolve
      })
      const seen: {
        second?: Promise<{ status: number; text: string }>
        voidsAtClaim?: number
        wroteNothing?: boolean
      } = {}
      const bought = carrier({
        replies: {
          label: [
            answers(labelBody(FIRST, 'FILE-FIRST')),
            answers(labelBody(SECOND, 'FILE-SECOND')),
          ],
        },
        onCall: async (stage, at) => {
          if (stage === 'label' && at === 1) await releaseRoute(parcel.shipment_id)
          if (stage === 'label' && at === 2) {
            seen.voidsAtClaim = bought.calls.cancel
            arrived()
            await gate
          }
        },
      })
      const record = shipments.recordLabel
      const spy = vi.spyOn(shipments, 'recordLabel').mockImplementation(async (...args) => {
        const written = await record(...args)
        if (!written && !seen.second) {
          seen.wroteNothing = true
          seen.second = buyRoute(parcel.shipment_id)
          await Promise.race([reachedSecond, seen.second])
        }
        return written
      })

      try {
        await asAdmin(parcel.staff, async () => {
          const first = await buyRoute(parcel.shipment_id)
          assert.equal(first.status, 409, first.text)

          assert.equal(seen.wroteNothing, true, 'the first record wrote a row')
          assert.equal(seen.voidsAtClaim, 0, 'the second buy claimed after the void was sent')
          assert.equal(bought.calls.cancel, 1, 'the label was not voided once')
          const row = await shipmentRowOf(c, parcel.shipment_id)
          assert.deepEqual([row.shipping_status, row.tracking_number], ['Label Pending', null])

          opened()
          const second = await seen.second
          assert.equal(second?.status, 200, second?.text)
        })
      } finally {
        opened()
        spy.mockRestore()
        await seen.second?.catch(() => {})
      }

      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual([row.tracking_number, row.shipping_status], [SECOND, 'Label Created'])
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})
