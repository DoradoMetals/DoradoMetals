import { test, afterAll, afterEach } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { afterStatement, recordStatements, transactionsIn } from '#shared/testing/statement-log.ts'
import { runWithActor } from '#shared/http/actor.ts'
import { statusOfDomainError } from '#shared/errors.ts'
import {
  FILE_TEXT,
  PICKUP_CONFIRMATION,
  answers,
  fedexStub,
  NO_LABEL,
  labelBody,
  refuses,
  timesOut,
} from '#shared/testing/fedex-stub.ts'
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
import * as relabel from '#logistics/shipping/relabel.ts'
import * as shipmentsRepo from '#db/shipping/shipments/repo.ts'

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
const NUMBER = '794600000001'
const CLAIM = (sql: string) => /SET\s+shipping_status\s*=\s*'Label Pending'/i.test(sql)
const RECORDS_LABEL = (sql: string) =>
  /UPDATE\s+shipping\.shipments\s+SET[\s\S]*\btracking_number\s*=\s*\$\d/i.test(sql)
const COMMIT = /^\s*COMMIT\s*$/i

const buy = (staff: { id: string }, shipment_id: string) =>
  asAdmin(staff, () => request(app).post(`/api/shipments/${shipment_id}/label`).send({}))

const cancelledLabelsOf = async (c: PoolClient, shipment_id: string) =>
  (
    await c.query(`SELECT tracking_number FROM shipping.cancelled_labels WHERE shipment_id = $1`, [
      shipment_id,
    ])
  ).rows

type Parcel = Awaited<ReturnType<typeof aParcelToLabel>>

type Missing = {
  what: string
  prepare: (c: PoolClient, parcel: Parcel) => Promise<void>
  replies?: NonNullable<Parameters<typeof fedexStub>[0]>['replies']
  error: RegExp
  address?: boolean
  rated?: boolean
}

const RATES_FAIL: Missing = {
  what: 'the rate quote fails with HTTP 503',
  prepare: async () => {},
  replies: { rates: refuses(503, 'rates are unavailable') },
  error: /./,
  rated: true,
}
const NO_RATE: Missing = {
  what: 'the carrier quotes no rate for the service',
  prepare: async () => {},
  replies: { rates: answers({ output: { rateReplyDetails: [] } }) },
  error: /quoted no rate/,
  rated: true,
}
const NO_ORDER: Missing = {
  what: 'the shipment belongs to no order',
  prepare: async (c, { shipment_id }) => {
    await c.query(`DELETE FROM fulfillments.shipments WHERE shipment_id = $1`, [shipment_id])
  },
  error: /belongs to no order/,
}
const NO_SERVICE: Missing = {
  what: 'no service is chosen',
  prepare: async (c, { shipment_id }) => {
    await c.query(`UPDATE shipping.shipments SET carrier_service_id = NULL WHERE id = $1`, [
      shipment_id,
    ])
  },
  error: /no service or package chosen/,
}
const NO_HANDOFF: Missing = {
  what: 'the handoff is not one the carrier offers',
  prepare: async (c, { shipment_id }) => {
    await c.query(`UPDATE shipping.shipments SET pickup_type = 'Unlisted Handoff' WHERE id = $1`, [
      shipment_id,
    ])
  },
  error: /names a handoff/,
}
const NO_ADDRESS: Missing = {
  what: 'the order has no delivery address',
  prepare: async () => {},
  address: false,
  error: /no address/,
}

const CAN_FAIL_WITHOUT_THE_CARRIER = [
  RATES_FAIL,
  NO_RATE,
  NO_ORDER,
  NO_SERVICE,
  NO_HANDOFF,
  NO_ADDRESS,
]

for (const missing of CAN_FAIL_WITHOUT_THE_CARRIER) {
  test(`buyLabel leaves the status as it was and makes no purchase when ${missing.what}`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c, { address: missing.address })
        await missing.prepare(c, parcel)
        const bought = carrier({ replies: missing.replies })
        const before = await statusOf(c, parcel.shipment_id)

        await assert.rejects(
          runWithActor(parcel.staff.id, () => labels.buyLabel(parcel.shipment_id)),
          missing.error
        )

        assert.equal(
          await statusOf(c, parcel.shipment_id),
          before,
          'the shipment was left claimed by a buy that failed without the carrier'
        )
        assert.equal(bought.calls.label, 0, 'the carrier was asked for a label')
        if (missing.rated) assert.equal(bought.calls.rates, 1, 'the rate quote was not asked for')
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

const RETURN_LEG_CANNOT_BE_BOUGHT = [NO_ORDER, NO_SERVICE, NO_ADDRESS]

for (const missing of RETURN_LEG_CANNOT_BE_BOUGHT) {
  test(`buyReturnLabel leaves the status as it was and makes no purchase when ${missing.what}`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c, { direction: 'Return', address: missing.address })
        await missing.prepare(c, parcel)
        const bought = carrier({ replies: missing.replies })
        const before = await statusOf(c, parcel.shipment_id)

        await assert.rejects(
          runWithActor(parcel.staff.id, () => labels.buyReturnLabel(parcel.shipment_id)),
          missing.error
        )

        assert.equal(
          await statusOf(c, parcel.shipment_id),
          before,
          'the shipment was left claimed by a return buy that failed without the carrier'
        )
        assert.equal(bought.calls.label, 0, 'the carrier was asked for a label')
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

for (const [name, buyWith, direction] of [
  ['buyLabel', labels.buyLabel, 'Inbound'],
  ['buyReturnLabel', labels.buyReturnLabel, 'Return'],
] as const) {
  test(`${name} sends the claim as the last statement before the purchase call`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c, { direction })
        const log: string[] = []
        carrier({
          onCall: (stage) => {
            if (stage === 'label') log.push('PURCHASE')
          },
        })
        const stop = recordStatements(log)
        try {
          await runWithActor(parcel.staff.id, () => buyWith(parcel.shipment_id))
        } finally {
          stop()
        }

        const claim = log.findIndex(CLAIM)
        const purchase = log.indexOf('PURCHASE')
        assert.ok(claim >= 0, 'no claim statement was sent')
        assert.ok(purchase > claim, 'the purchase call came before the claim')
        assert.equal(
          log.slice(claim + 1, purchase).filter((sql) => !COMMIT.test(sql)).length,
          0,
          `a statement came between the claim and the purchase call: ${log.slice(claim + 1, purchase).join(' | ')}`
        )
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

for (const status of [400, 422]) {
  test(`a purchase the carrier refuses with ${status} answers 422 with the carrier's message and releases the claim`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c, { handoff: 'Carrier Pickup' })
        const message = `The recipient address cannot be used (${status}).`
        const bought = carrier({
          tracking: NUMBER,
          replies: { label: [refuses(status, message), answers(labelBody(NUMBER))] },
        })
        const before = { row: await shipmentRowOf(c, parcel.shipment_id) }
        const charge = await chargeOf(c, parcel.order_id)

        const refused = await buy(parcel.staff, parcel.shipment_id)

        assert.equal(refused.status, 422, refused.text)
        assert.ok(
          refused.text.includes(message),
          `the carrier's message is missing: ${refused.text}`
        )
        assert.deepEqual(await shipmentRowOf(c, parcel.shipment_id), before.row)
        assert.equal(await statusOf(c, parcel.shipment_id), null)
        assert.deepEqual(await chargeOf(c, parcel.order_id), charge, 'a refusal left a charge')
        assert.deepEqual(await pickupsOf(c, parcel.shipment_id), [], 'a refusal left a pickup row')
        assert.equal(bought.calls.pickup, 0, 'a pickup was booked for a refused purchase')

        const again = await buy(parcel.staff, parcel.shipment_id)
        assert.equal(bought.calls.label, 2, 'the second buy did not reach the purchase call')
        assert.equal(again.status, 200, again.text)
        assert.equal((await shipmentRowOf(c, parcel.shipment_id)).tracking_number, NUMBER)
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

const UNKNOWN_RESULTS = [
  ['a time-out', timesOut()],
  ['a 503', refuses(503, 'the service is unavailable')],
] as const

for (const [what, reply] of UNKNOWN_RESULTS) {
  test(`a purchase that ends in ${what} keeps the claim: the shipment stays Label Pending and a second buy answers 409`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c, { handoff: 'Carrier Pickup' })
        const bought = carrier({ replies: { label: reply } })

        const first = await buy(parcel.staff, parcel.shipment_id)

        assert.ok(first.status >= 500, `answered ${first.status}: ${first.text}`)
        const row = await shipmentRowOf(c, parcel.shipment_id)
        assert.deepEqual([row.shipping_status, row.tracking_number], ['Label Pending', null])

        const second = await buy(parcel.staff, parcel.shipment_id)

        assert.equal(second.status, 409, second.text)
        assert.equal(bought.calls.label, 1, 'a second purchase was made on a claimed shipment')
        assert.equal(await statusOf(c, parcel.shipment_id), 'Label Pending')
        assert.equal(bought.calls.pickup, 0)
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

test('a label with no file is voided once; with the void confirmed the claim is released, the route answers 422 and nothing is on record', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      const bought = carrier({
        tracking: NUMBER,
        replies: { label: [answers(labelBody(NUMBER, null)), answers(labelBody(NUMBER))] },
      })

      const first = await buy(parcel.staff, parcel.shipment_id)

      assert.equal(first.status, 422, first.text)
      assert.equal(bought.calls.cancel, 1, 'the label with no file was not voided once')
      assert.ok(
        JSON.stringify(bought.requests.cancel[0]).includes(NUMBER),
        'the void named another label'
      )
      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual([row.shipping_status, row.tracking_number, row.label], [null, null, null])
      assert.deepEqual(await cancelledLabelsOf(c, parcel.shipment_id), [])

      const again = await buy(parcel.staff, parcel.shipment_id)
      assert.equal(bought.calls.label, 2, 'the released shipment could not be bought again')
      assert.equal(again.status, 200, again.text)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a label with no file whose void fails keeps the claim and records no label', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      const bought = carrier({
        tracking: NUMBER,
        replies: {
          label: answers(labelBody(NUMBER, null)),
          cancel: refuses(503, 'the void is unavailable'),
        },
      })

      const first = await buy(parcel.staff, parcel.shipment_id)

      assert.ok(first.status >= 400, `answered ${first.status}: ${first.text}`)
      assert.equal(bought.calls.cancel, 1)
      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual([row.shipping_status, row.tracking_number], ['Label Pending', null])
      assert.deepEqual(await cancelledLabelsOf(c, parcel.shipment_id), [])

      const second = await buy(parcel.staff, parcel.shipment_id)
      assert.equal(second.status, 409, second.text)
      assert.equal(bought.calls.label, 1)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

const PICKUP_FAILS = [
  ['a 503', refuses(503, 'pickups are unavailable')],
  ['a time-out', timesOut()],
] as const

for (const [what, reply] of PICKUP_FAILS) {
  test(`a pickup that fails with ${what} leaves a recorded label, one charge and no pickup row, and the buy answers 200`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c, { handoff: 'Carrier Pickup' })
        const bought = carrier({ tracking: NUMBER, charge: 18.5, replies: { pickup: reply } })

        const res = await buy(parcel.staff, parcel.shipment_id)

        assert.equal(res.status, 200, res.text)
        assert.equal(bought.calls.pickup, 1, 'no pickup was asked for')
        const row = await shipmentRowOf(c, parcel.shipment_id)
        assert.equal(row.tracking_number, NUMBER)
        assert.equal(row.shipping_status, 'Label Created')
        assert.equal(Buffer.from(row.label).toString(), FILE_TEXT)
        assert.equal(Number(row.cost), 18.5)
        assert.deepEqual(await chargeOf(c, parcel.order_id), [
          { shipping: 18.5, shipping_service: parcel.service_code },
        ])
        assert.deepEqual(await pickupsOf(c, parcel.shipment_id), [])
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

test('a pickup the carrier confirms leaves the recorded label, one charge and one pickup row', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c, { handoff: 'Carrier Pickup' })
      carrier({ tracking: NUMBER, charge: 18.5 })

      const res = await buy(parcel.staff, parcel.shipment_id)

      assert.equal(res.status, 200, res.text)
      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual([row.tracking_number, row.shipping_status], [NUMBER, 'Label Created'])
      assert.deepEqual(await chargeOf(c, parcel.order_id), [
        { shipping: 18.5, shipping_service: parcel.service_code },
      ])
      assert.deepEqual(await pickupsOf(c, parcel.shipment_id), [
        { confirmation_number: PICKUP_CONFIRMATION, status: 'scheduled' },
      ])
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('the label is recorded and committed before the carrier is asked for the pickup', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c, { handoff: 'Carrier Pickup' })
      const log: string[] = []
      carrier({
        tracking: NUMBER,
        onCall: (stage) => {
          if (stage === 'pickup') log.push('PICKUP')
        },
      })
      const stop = recordStatements(log)
      try {
        await runWithActor(parcel.staff.id, () => labels.buyLabel(parcel.shipment_id))
      } finally {
        stop()
      }

      const record = log.findIndex(RECORDS_LABEL)
      const pickup = log.indexOf('PICKUP')
      assert.ok(record >= 0, 'no statement recorded the label')
      assert.ok(pickup >= 0, 'the carrier was not asked for a pickup')
      const committed = log.findIndex((sql, at) => at > record && COMMIT.test(sql))
      assert.ok(
        committed >= 0 && committed < pickup,
        'the pickup was booked before the label was committed'
      )
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

const CHARGES = (sql: string) => /UPDATE\s+orders\.transactions\s+SET/i.test(sql)

test('a record transaction that fails after the label is bought keeps the claim, leaves the charge and the cost as they were, and a second buy answers 409', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      const bought = carrier({ tracking: NUMBER })
      const before = {
        charge: await chargeOf(c, parcel.order_id),
        cost: (await shipmentRowOf(c, parcel.shipment_id)).cost,
      }
      let charged = false
      let recorded = false
      const failing = afterStatement(
        (sql, { inTransaction }) => {
          if (!inTransaction) return false
          if (CHARGES(sql)) charged = true
          if (RECORDS_LABEL(sql)) recorded = true
          return charged && recorded && (CHARGES(sql) || RECORDS_LABEL(sql))
        },
        async () => {
          throw new Error('the record failed')
        }
      )
      try {
        const first = await buy(parcel.staff, parcel.shipment_id)
        assert.ok(first.status >= 500, `answered ${first.status}: ${first.text}`)
      } finally {
        failing.stop()
      }

      assert.ok(failing.ran(), 'the charge and the shipment write were not both sent')
      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual([row.shipping_status, row.tracking_number], ['Label Pending', null])
      assert.deepEqual(await chargeOf(c, parcel.order_id), before.charge, 'the charge was kept')
      assert.equal(row.cost, before.cost, 'the cost was kept')

      const second = await buy(parcel.staff, parcel.shipment_id)
      assert.equal(second.status, 409, second.text)
      assert.equal(bought.calls.label, 1)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('two buys of one shipment, the second sent once the first has claimed it: one reaches the purchase call and the other answers 409', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      const bought = carrier({ tracking: NUMBER })
      const seen: { second?: { status: number; text: string } } = {}
      const hook = afterStatement(
        (sql) => CLAIM(sql),
        async () => {
          seen.second = await buy(parcel.staff, parcel.shipment_id)
        }
      )
      try {
        const first = await buy(parcel.staff, parcel.shipment_id)
        assert.equal(first.status, 200, first.text)
      } finally {
        hook.stop()
      }

      assert.ok(hook.ran(), 'the first buy sent no claim')
      assert.equal(seen.second?.status, 409, seen.second?.text)
      assert.equal(bought.calls.label, 1, 'both buys reached the purchase call')
      assert.equal((await shipmentRowOf(c, parcel.shipment_id)).tracking_number, NUMBER)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('two buys of one shipment, the first having read it before the second bought a label: the first answers 409 and only the second purchased', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      const bought = carrier({ tracking: NUMBER })
      const seen: { second?: { status: number; text: string } } = {}
      const hook = afterStatement(
        (sql) => /FROM\s+shipping\.shipments/i.test(sql) && /\bSELECT\b/i.test(sql),
        async () => {
          seen.second = await buy(parcel.staff, parcel.shipment_id)
        }
      )
      try {
        await assert.rejects(
          runWithActor(parcel.staff.id, () => labels.buyLabel(parcel.shipment_id)),
          (err: unknown) => statusOfDomainError(err) === 409
        )
      } finally {
        hook.stop()
      }

      assert.ok(hook.ran(), 'the first buy read no shipment')
      assert.equal(seen.second?.status, 200, seen.second?.text)
      assert.equal(bought.calls.label, 1, 'both buys reached the purchase call')
      assert.equal((await shipmentRowOf(c, parcel.shipment_id)).tracking_number, NUMBER)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('the release after a refusal is one statement in a committed transaction of its own, sent after the purchase call', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      const log: string[] = []
      const via: string[] = []
      carrier({
        replies: { label: refuses(422, 'The recipient address cannot be used.') },
        onCall: (stage) => {
          if (stage === 'label') {
            log.push('PURCHASE')
            via.push('carrier')
          }
        },
      })
      const stop = recordStatements(log, via)
      try {
        await assert.rejects(
          runWithActor(parcel.staff.id, () => labels.buyLabel(parcel.shipment_id))
        )
      } finally {
        stop()
      }

      const purchase = log.indexOf('PURCHASE')
      assert.ok(purchase >= 0, 'the carrier was not asked for a label')
      const span = transactionsIn(log).find(({ from }) => from > purchase)
      assert.ok(span, 'no transaction was opened after the purchase call')
      const written = log.slice(span.from + 1, span.to).filter((sql) => !/set_config/i.test(sql))
      assert.equal(written.length, 1, `the release is not one statement: ${written.join(' | ')}`)
      assert.match(written[0]!, /UPDATE\s+shipping\.shipments/i)
      assert.equal(span.ended, 'COMMIT')
      assert.equal(via[span.from], via[span.to], 'the release did not commit on its own connection')
      assert.equal(await statusOf(c, parcel.shipment_id), null)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

const AFTER_A_RELABEL = [
  [
    'a refusal releases the claim and leaves the shipment empty',
    refuses(422, 'The recipient address cannot be used.'),
    null,
  ],
  ['an unknown result keeps the claim', timesOut(), 'Label Pending'],
] as const

for (const [what, reply, status] of AFTER_A_RELABEL) {
  test(`an address change retires the first label as relabelled, and when the new purchase ends otherwise than in a label ${what}`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c)
        await c.query(
          `UPDATE shipping.shipments
              SET tracking_number = '794600000010', label = convert_to('FIRST-LABEL-FILE', 'UTF8'),
                  label_type = 'Generated', shipping_status = 'Label Created'
            WHERE id = $1`,
          [parcel.shipment_id]
        )
        const bought = carrier({ replies: { label: reply } })
        const shipments = await shipmentsRepo.getForOrder(parcel.order_id, c)

        await runWithActor(parcel.staff.id, () => relabel.relabel(shipments))

        assert.equal(bought.calls.cancel, 1, 'the first label was not voided once')
        assert.equal(bought.calls.label, 1, 'the new label was not asked for once')
        const row = await shipmentRowOf(c, parcel.shipment_id)
        assert.deepEqual([row.tracking_number, row.shipping_status], [null, status])
        assert.deepEqual(
          (
            await c.query(
              `SELECT tracking_number, reason FROM shipping.cancelled_labels WHERE shipment_id = $1`,
              [parcel.shipment_id]
            )
          ).rows,
          [{ tracking_number: '794600000010', reason: 'relabelled' }]
        )
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

const SRC = path.resolve(import.meta.dirname, '..', '..', '..', '..')

function* sqlFilesUnder(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'tests') yield* sqlFilesUnder(full)
    } else if (entry.name.endsWith('.sql')) {
      yield full
    }
  }
}

test('no statement that writes a shipment and names Label Pending reads a time, so no claim is released by age', () => {
  const naming = [...sqlFilesUnder(path.join(SRC, 'db'))]
    .map((file) => ({ file, text: readFileSync(file, 'utf8').replace(/--.*$/gm, '') }))
    .filter(({ text }) => /UPDATE\s+shipping\.shipments/i.test(text) && /Label Pending/.test(text))
  assert.ok(naming.length >= 1, 'no statement writes a shipment and names Label Pending')
  for (const { file, text } of naming) {
    assert.doesNotMatch(
      text,
      /\binterval\b|\bnow\s*\(|current_timestamp|\bcreated_at\b|\bage\s*\(/i,
      `${path.relative(SRC, file)} reads a time`
    )
  }
})

test('a purchase answered with neither a tracking number nor a file keeps the claim, releases nothing and answers 500 or above', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      const log: string[] = []
      const bought = carrier({
        replies: { label: answers(NO_LABEL) },
        onCall: (stage) => {
          if (stage === 'label') log.push('PURCHASE')
        },
      })
      const stop = recordStatements(log)
      let res
      try {
        res = await buy(parcel.staff, parcel.shipment_id)
      } finally {
        stop()
      }

      assert.ok(res.status >= 500, `answered ${res.status}: ${res.text}`)
      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual(
        [row.shipping_status, row.tracking_number, row.label],
        ['Label Pending', null, null]
      )
      const after = log.slice(log.indexOf('PURCHASE') + 1)
      assert.deepEqual(
        after.filter((sql) => /UPDATE\s+shipping\.shipments/i.test(sql)),
        [],
        'a statement wrote the shipment after the purchase'
      )
      assert.equal(bought.calls.cancel, 0, 'a void was sent for a label with no number')
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a return purchase answered with neither a tracking number nor a file keeps the claim and releases nothing', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c, { direction: 'Return' })
      const bought = carrier({ replies: { label: answers(NO_LABEL) } })

      await assert.rejects(
        runWithActor(parcel.staff.id, () => labels.buyReturnLabel(parcel.shipment_id)),
        (err: unknown) => statusOfDomainError(err) === null
      )

      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual([row.shipping_status, row.tracking_number], ['Label Pending', null])
      assert.equal(bought.calls.cancel, 0, 'a void was sent for a label with no number')
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

const BOUGHT_BY = [
  ['buyLabel', 'Inbound'],
  ['buyReturnLabel', 'Return'],
] as const

const buyWith = (direction: 'Inbound' | 'Return', shipment_id: string) =>
  direction === 'Inbound' ? labels.buyLabel(shipment_id) : labels.buyReturnLabel(shipment_id)

for (const [name, direction] of BOUGHT_BY) {
  test(`${name} sets the fulfillment of the shipment to PENDING when it records the label`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c, { direction })
        await setFulfillmentStatus(c, parcel.shipment_id, 'DROPPED_OFF')
        assert.equal((await fulfillmentRowOf(c, parcel.shipment_id)).status, 'DROPPED_OFF')
        carrier({ tracking: NUMBER })

        await runWithActor(parcel.staff.id, () => buyWith(direction, parcel.shipment_id))

        assert.equal((await shipmentRowOf(c, parcel.shipment_id)).shipping_status, 'Label Created')
        assert.equal((await fulfillmentRowOf(c, parcel.shipment_id)).status, 'PENDING')
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })

  test(`${name} records a label whose label_type is Generated`, async () => {
    await inPinnedTransaction(
      async (c) => {
        const parcel = await aParcelToLabel(c, { direction })
        await c.query(`UPDATE shipping.shipments SET label_type = 'Imported' WHERE id = $1`, [
          parcel.shipment_id,
        ])
        assert.equal((await shipmentRowOf(c, parcel.shipment_id)).label_type, 'Imported')
        carrier({ tracking: NUMBER })

        await runWithActor(parcel.staff.id, () => buyWith(direction, parcel.shipment_id))

        const row = await shipmentRowOf(c, parcel.shipment_id)
        assert.deepEqual([row.tracking_number, row.label_type], [NUMBER, 'Generated'])
      },
      { actor: OPTS.actor, lock: OPTS.lock }
    )
  })
}

test('a return buy keeps the cost the return leg held when it records the label', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c, { direction: 'Return' })
      await c.query(`UPDATE shipping.shipments SET cost = 12.34 WHERE id = $1`, [
        parcel.shipment_id,
      ])
      assert.equal(Number((await shipmentRowOf(c, parcel.shipment_id)).cost), 12.34)
      carrier({ tracking: NUMBER })

      await runWithActor(parcel.staff.id, () => labels.buyReturnLabel(parcel.shipment_id))

      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual([row.tracking_number, row.shipping_status], [NUMBER, 'Label Created'])
      assert.equal(Number(row.cost), 12.34)
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})

test('a buy records the cost of its label over the cost the shipment held', async () => {
  await inPinnedTransaction(
    async (c) => {
      const parcel = await aParcelToLabel(c)
      await c.query(`UPDATE shipping.shipments SET cost = 99.99 WHERE id = $1`, [
        parcel.shipment_id,
      ])
      assert.equal(Number((await shipmentRowOf(c, parcel.shipment_id)).cost), 99.99)
      carrier({ tracking: NUMBER, charge: 31.25 })

      const res = await buy(parcel.staff, parcel.shipment_id)

      assert.equal(res.status, 200, res.text)
      const row = await shipmentRowOf(c, parcel.shipment_id)
      assert.deepEqual([row.tracking_number, Number(row.cost)], [NUMBER, 31.25])
      assert.deepEqual(await chargeOf(c, parcel.order_id), [
        { shipping: 31.25, shipping_service: parcel.service_code },
      ])
    },
    { actor: OPTS.actor, lock: OPTS.lock }
  )
})
