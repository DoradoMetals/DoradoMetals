import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { inRollback } from '#shared/testing/rollback.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser, anOrder, aTag } from '#shared/testing/builders/index.ts'
import * as inbound from '#db/payments/inbound/repo.ts'

afterAll(async () => {
  await pool.end()
})

type Direction = 'purchase' | 'sale'
const PREFIX: Record<Direction, string> = { purchase: 'PO-', sale: 'SO-' }

const inRung = <T>(fn: (c: PoolClient) => Promise<T>) => inRollback(fn, { lock: LOCKS.ORDERS })

async function aWireWithMemo(c: PoolClient, memo: string) {
  const wire = await inbound.create(
    {
      source: 'plaid',
      external_id: `ref-${aTag()}`,
      amount: 12,
      occurred_at: '2026-09-05T12:00:00.000Z',
      counterparty_name: null,
      memo,
      account_ref: null,
    },
    c
  )
  assert.ok(wire)
  return wire
}

// The rung of one wire against one order, for each memo.
async function rungsFor(c: PoolClient, direction: Direction, memos: (n: number) => string[]) {
  const order = await anOrder(c, await aUser(c), { direction })
  const found: [string, string | undefined][] = []
  for (const memo of memos(order.number)) {
    const wire = await aWireWithMemo(c, memo)
    const candidates = await inbound.candidates(order.id, null, c)
    found.push([memo, candidates.find((row) => row.id === wire.id)?.rung])
  }
  return found
}

for (const direction of ['purchase', 'sale'] as const) {
  const p = PREFIX[direction]

  test(`a ${direction} order is not matched by a memo that holds a longer ${p} number`, async () => {
    await inRung(async (c) => {
      const found = await rungsFor(c, direction, (n) => [
        `${p}${n}3`,
        `${p}${n}34`,
        `${p}${n}0`,
        `ACH ${p}${n}9 INV`,
      ])
      for (const [memo, rung] of found) {
        assert.equal(rung, 'manual', `${memo} ranked ${rung}`)
      }
    })
  })

  test(`a ${direction} order is not matched by a memo that holds its number behind a letter`, async () => {
    await inRung(async (c) => {
      const found = await rungsFor(c, direction, (n) => [
        `X${p}${n}`,
        `ABC${p}${n}`,
        `ref X${p}${n}.`,
      ])
      for (const [memo, rung] of found) {
        assert.equal(rung, 'manual', `${memo} ranked ${rung}`)
      }
    })
  })

  test(`a ${direction} order is matched by a memo that holds its whole number`, async () => {
    await inRung(async (c) => {
      const found = await rungsFor(c, direction, (n) => [
        `${p}${n}`,
        `ref ${p}${n}.`,
        `${p}${n}/INV`,
        `${p.toLowerCase()}${n}`,
        `ACH ${p}${n} PAYMENT`,
        `${p}${n}, ${p}${n}3`,
        `${p}${n}3 and ${p}${n}`,
      ])
      for (const [memo, rung] of found) {
        assert.equal(rung, 'reference', `${JSON.stringify(memo)} ranked ${rung}`)
      }
    })
  })
}

test('a purchase order is not matched by the sale prefix, nor a sale order by the purchase prefix', async () => {
  await inRung(async (c) => {
    const wrongWay = await rungsFor(c, 'purchase', (n) => [`SO-${n}`])
    assert.deepEqual(wrongWay, [[wrongWay[0]![0], 'manual']])
    const other = await rungsFor(c, 'sale', (n) => [`PO-${n}`])
    assert.deepEqual(other, [[other[0]![0], 'manual']])
  })
})

test('a whole number ranks above a longer one when both are in the feed', async () => {
  await inRung(async (c) => {
    const order = await anOrder(c, await aUser(c), { direction: 'purchase' })
    const longer = await aWireWithMemo(c, `PO-${order.number}3`)
    const whole = await aWireWithMemo(c, `PO-${order.number}`)

    const candidates = await inbound.candidates(order.id, null, c)

    assert.equal(candidates.find((row) => row.id === whole.id)?.rung, 'reference')
    assert.equal(candidates.find((row) => row.id === longer.id)?.rung, 'manual')
    assert.equal(candidates[0]?.id, whole.id)
  })
})
