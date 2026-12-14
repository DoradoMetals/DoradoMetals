import { test } from 'vitest'
import assert from 'node:assert/strict'
import { asDomainError } from '#shared/db/pg-error.ts'
import { Invalid } from '#shared/errors.ts'

// The map from a database error to a domain error knows one case: a row that
// names a key which is not there. Any other database error, a time the
// database cannot read included, is handed back as it came, so the answer of a
// route is the answer it has for any error nobody mapped.

const failure = (code: string, detail?: string) =>
  Object.assign(new Error(`database error ${code}`), { code, detail })

const NOT_MAPPED: [string, string][] = [
  ['22007', 'invalid_datetime_format'],
  ['22008', 'datetime_field_overflow'],
  ['22009', 'invalid_time_zone_displacement_value'],
  ['22021', 'character_not_in_repertoire'],
  ['22023', 'invalid_parameter_value'],
  ['23505', 'unique_violation'],
]

for (const [code, name] of NOT_MAPPED) {
  test(`a ${code} error (${name}) is handed back unchanged`, () => {
    const err = failure(code)
    assert.equal(asDomainError(err), err)
  })
}

test('an error with no code, and a value that is no error, are handed back unchanged', () => {
  const plain = new Error('plain')
  assert.equal(asDomainError(plain), plain)
  assert.equal(asDomainError(undefined), undefined)
  assert.equal(asDomainError(null), null)
})

test('a key that is not present becomes a domain error that names the column', () => {
  const err = failure('23503', 'Key (refiner_id)=(x) is not present in table "refiners".')
  const mapped = asDomainError(err)
  assert.ok(mapped instanceof Invalid, 'the key error was not mapped')
  assert.match((mapped as Invalid).message, /refiner_id/)
})
