import { test } from 'vitest'
import assert from 'node:assert/strict'
import * as rules from '#refining/rules.ts'
import { Conflict, DomainError, statusOfDomainError } from '#shared/errors.ts'
import type { Lot, RefiningSettlementLot } from '@dorado/contracts'

const FIRST = 'abcdef01-2345-4678-89ab-cdef01234567'
const SECOND = 'abcdef02-2345-4678-89ab-cdef01234567'
const THIRD = 'abcdef03-2345-4678-89ab-cdef01234567'

const lot = (id: string, settled_at: string | null) => ({ id, settled_at }) as unknown as Lot
const named = (...ids: string[]) => ids.map((lot_id) => ({ lot_id })) as RefiningSettlementLot[]

const refusal = (fn: () => void): unknown => {
  try {
    fn()
  } catch (err) {
    return err
  }
  return null
}

test('assertUnsettled passes when every named lot is on the list and unsettled', () => {
  assert.doesNotThrow(() =>
    rules.assertUnsettled([lot(FIRST, null), lot(SECOND, null)], named(FIRST, SECOND))
  )
})

test('assertUnsettled passes a lot of the list that the settlement does not name', () => {
  assert.doesNotThrow(() =>
    rules.assertUnsettled([lot(FIRST, null), lot(SECOND, '2026-01-02T00:00:00.000Z')], named(FIRST))
  )
})

test('assertUnsettled refuses a named lot that is already settled with a conflict', () => {
  const err = refusal(() =>
    rules.assertUnsettled([lot(FIRST, '2026-01-02T00:00:00.000Z')], named(FIRST))
  )
  assert.ok(err instanceof Conflict, 'a settled lot was not refused with a conflict')
  assert.match((err as Error).message, new RegExp(FIRST))
})

test('assertUnsettled refuses a named lot that is not on the list', () => {
  const err = refusal(() => rules.assertUnsettled([], named(FIRST)))
  assert.ok(err instanceof DomainError, 'a lot that is not on the list was passed')
  assert.notEqual(statusOfDomainError(err), null)
})

test('assertUnsettled refuses when one of several named lots is not on the list', () => {
  const err = refusal(() =>
    rules.assertUnsettled([lot(FIRST, null), lot(SECOND, null)], named(FIRST, THIRD, SECOND))
  )
  assert.ok(err instanceof DomainError, 'a lot that is not on the list was passed')
})

test('assertUnsettled refuses when a settled lot and an unlisted lot are both named', () => {
  const err = refusal(() =>
    rules.assertUnsettled(
      [lot(FIRST, '2026-01-02T00:00:00.000Z'), lot(SECOND, null)],
      named(SECOND, FIRST, THIRD)
    )
  )
  assert.ok(err instanceof DomainError)
})
