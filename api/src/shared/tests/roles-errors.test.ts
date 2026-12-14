import { test } from 'vitest'
import assert from 'node:assert/strict'
import * as errors from '#shared/errors.ts'

// Ruling 155: an employee reading a row not assigned to them is refused with
// 403 (`NotAssigned`), a named domain error raised from rules.ts.

test('NotAssigned is a Forbidden domain error that renders as 403', () => {
  const NotAssigned = (errors as Record<string, unknown>).NotAssigned as
    (new (message: string) => Error) | undefined
  assert.equal(typeof NotAssigned, 'function', '#shared/errors.ts does not export NotAssigned')
  const err = new NotAssigned!('ask the owner')
  assert.ok(err instanceof errors.Forbidden)
  assert.equal(err.name, 'NotAssigned')
  assert.equal(errors.statusOfDomainError(err), 403)
})
