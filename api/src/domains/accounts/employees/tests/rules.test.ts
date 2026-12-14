import { test } from 'vitest'
import assert from 'node:assert/strict'
import { Conflict } from '#shared/errors.ts'
import * as rules from '#accounts/employees/rules.ts'

// Round 5, rule 5: the last-owner rule compares ids as ids, without regard to
// the case they were written in. `owner_ids` is what the database holds (lower
// case); the id named in the request is whatever the caller wrote.

const LOWER = '5f3a9c1e-7b2d-4e8a-9c4f-0a1b2c3d4e5f'
const UPPER = LOWER.toUpperCase()
const MIXED = '5F3A9c1e-7B2d-4E8a-9C4f-0A1b2C3d4E5f'
const ANOTHER = '9e8d7c6b-5a49-4382-b1a0-f9e8d7c6b5a4'

const SPELLINGS: [string, string[], string][] = [
  ['the same spelling', [LOWER], LOWER],
  ['the stored id in lower case, the named id in upper case', [LOWER], UPPER],
  ['the stored id in upper case, the named id in lower case', [UPPER], LOWER],
  ['the stored id in lower case, the named id in mixed case', [LOWER], MIXED],
  ['the stored id in mixed case, the named id in lower case', [MIXED], LOWER],
]

for (const [what, owners, named] of SPELLINGS) {
  test(`the only owner is refused any other role: ${what}`, () => {
    for (const role of ['employee', 'verified_user', 'user'] as const) {
      assert.throws(
        () => rules.assertAnOwnerRemains([...owners], named, role),
        Conflict,
        `${role} left no owner and was accepted`
      )
    }
  })
}

test('a role change that leaves an owner is accepted', () => {
  assert.doesNotThrow(
    () => rules.assertAnOwnerRemains([LOWER, ANOTHER], LOWER, 'employee'),
    'a second owner'
  )
  assert.doesNotThrow(
    () => rules.assertAnOwnerRemains([LOWER, ANOTHER], UPPER, 'employee'),
    'a second owner, upper case'
  )
  assert.doesNotThrow(
    () => rules.assertAnOwnerRemains([LOWER], ANOTHER, 'employee'),
    'someone who is not the owner'
  )
  assert.doesNotThrow(
    () => rules.assertAnOwnerRemains([LOWER], UPPER, 'owner'),
    'the owner role named again'
  )
  assert.doesNotThrow(() => rules.assertAnOwnerRemains([LOWER], UPPER, undefined), 'no role named')
})
