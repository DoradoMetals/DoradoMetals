import { test } from 'vitest'
import assert from 'node:assert/strict'
import {
  LeadAssignBody,
  LeadPatch,
  OrderLotLine,
  OrderPatch,
  RefiningSettlement,
  UserPatch,
} from '@dorado/contracts'
import { strictBody, uuidField, uuidLike, uuidParam } from '#shared/http/validate.ts'

const LOWER = 'abcdef01-2345-4678-89ab-cdef01234567'
const UPPER = LOWER.toUpperCase()
const MIXED = 'AbCdEf01-2345-4678-89aB-cDeF01234567'

const refusedWith400 = (fn: () => unknown) =>
  assert.throws(fn, (err: any) => {
    assert.equal(err.statusCode, 400)
    return true
  })

test('uuidParam returns the lower-case form of an upper-case or a mixed-case id', () => {
  assert.equal(uuidParam({ params: { id: UPPER } }, 'id'), LOWER)
  assert.equal(uuidParam({ params: { id: MIXED } }, 'id'), LOWER)
})

test('uuidField returns the lower-case form of an upper-case or a mixed-case id', () => {
  assert.equal(uuidField({ lot_id: UPPER }, 'lot_id'), LOWER)
  assert.equal(uuidField({ lot_id: MIXED }, 'lot_id'), LOWER)
})

test('uuidLike returns the lower-case form of an upper-case or a mixed-case id', () => {
  assert.equal(uuidLike.parse(UPPER), LOWER)
  assert.equal(uuidLike.parse(MIXED), LOWER)
})

test('uuidLike leaves a lower-case id as it is and refuses a value of another shape', () => {
  assert.equal(uuidLike.parse(LOWER), LOWER)
  assert.equal(uuidLike.safeParse('not-a-uuid').success, false)
  assert.equal(uuidLike.safeParse(LOWER.replaceAll('-', '')).success, false)
  assert.equal(uuidLike.safeParse(`{${LOWER}}`).success, false)
})

test('uuidParam and uuidField refuse an id written without hyphens or in braces', () => {
  for (const spelled of [LOWER.replaceAll('-', ''), `{${LOWER}}`]) {
    refusedWith400(() => uuidParam({ params: { id: spelled } }, 'id'))
    refusedWith400(() => uuidField({ id: spelled }, 'id'))
  }
})

test('a body of the orders domain comes back with its id fields in lower case', () => {
  assert.deepEqual(strictBody(OrderLotLine, { lot_id: UPPER }), { lot_id: LOWER })
  assert.deepEqual(strictBody(OrderLotLine, { lot_id: MIXED }), { lot_id: LOWER })
  assert.equal(strictBody(OrderPatch, { assigned_to_id: UPPER }).assigned_to_id, LOWER)
})

test('a body of the crm domain comes back with its assignee in lower case, and null stays null', () => {
  assert.equal(strictBody(LeadPatch, { assigned_to_id: UPPER }).assigned_to_id, LOWER)
  assert.equal(strictBody(LeadPatch, { assigned_to_id: MIXED }).assigned_to_id, LOWER)
  assert.equal(strictBody(LeadPatch, { assigned_to_id: null }).assigned_to_id, null)
  assert.equal('assigned_to_id' in strictBody(LeadPatch, {}), false)
})

test('a body of the accounts domain comes back with its assignee in lower case', () => {
  assert.equal(strictBody(UserPatch, { assigned_to_id: UPPER }).assigned_to_id, LOWER)
})

test('a body of the refining domain comes back with the id of each named lot in lower case', () => {
  const parsed = strictBody(RefiningSettlement, {
    lots: [{ lot_id: UPPER }, { lot_id: MIXED }, { lot_id: LOWER }],
  })
  assert.deepEqual(
    parsed.lots.map((line) => line.lot_id),
    [LOWER, LOWER, LOWER]
  )
})

test('a list of ids in a body comes back in lower case, item by item', () => {
  const parsed = strictBody(LeadAssignBody, {
    lead_ids: [UPPER, MIXED, LOWER],
    assigned_to_id: UPPER,
  })
  assert.deepEqual(parsed.lead_ids, [LOWER, LOWER, LOWER])
  assert.equal(parsed.assigned_to_id, LOWER)
})

test('an id field of a body refuses a value that is not a uuid', () => {
  refusedWith400(() => strictBody(OrderLotLine, { lot_id: 'not-a-uuid' }))
  refusedWith400(() => strictBody(OrderLotLine, { lot_id: LOWER.replaceAll('-', '') }))
  refusedWith400(() => strictBody(LeadAssignBody, { lead_ids: [LOWER, 'x'], assigned_to_id: null }))
})

const AROUND = [
  ['a space before it', ` ${LOWER}`],
  ['a space after it', `${LOWER} `],
  ['braces around it', `{${LOWER}}`],
] as const

for (const [what, spelled] of AROUND) {
  test(`a body id with ${what} is refused with 400 through strictBody`, () => {
    refusedWith400(() => strictBody(OrderLotLine, { lot_id: spelled }))
    refusedWith400(() => strictBody(LeadPatch, { assigned_to_id: spelled }))
    refusedWith400(() => strictBody(LeadAssignBody, { lead_ids: [spelled], assigned_to_id: null }))
  })

  test(`uuidLike refuses an id with ${what}`, () => {
    assert.equal(uuidLike.safeParse(spelled).success, false)
  })
}
