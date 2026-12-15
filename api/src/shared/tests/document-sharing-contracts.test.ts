import { test } from 'vitest'
import assert from 'node:assert/strict'
import * as contracts from '@dorado/contracts'

const C = contracts as unknown as Record<string, any>

const STAFF_KEYS = [
  'available',
  'created_at',
  'created_by_id',
  'imported',
  'kind',
  'name',
  'pdf_id',
  'shared_at',
  'shared_by_id',
  'size_bytes',
]

const CUSTOMER_KEYS = STAFF_KEYS.filter(
  (key) => !['created_by_id', 'shared_at', 'shared_by_id'].includes(key)
)

const ID = '3f1c2a54-8b0e-4d6a-9a52-6a1d2b7c9e10'

const shape = (name: string): Record<string, any> => {
  assert.ok(C[name], `@dorado/contracts does not export ${name}`)
  return C[name].shape as Record<string, any>
}

const staffRow = {
  kind: 'invoice',
  name: 'Invoice',
  available: true,
  pdf_id: ID,
  size_bytes: 120,
  created_at: '2030-01-02T03:04:05.000Z',
  created_by_id: ID,
  imported: true,
  shared_at: null,
  shared_by_id: null,
}

const customerRow = {
  kind: 'invoice',
  name: 'Invoice',
  available: true,
  pdf_id: ID,
  size_bytes: 120,
  created_at: '2030-01-02T03:04:05.000Z',
  imported: true,
}

const accepts = (name: string, value: unknown) => C[name].safeParse(value).success === true

test('the Pdf row carries imported, shared_at and shared_by_id', () => {
  const pdf = shape('Pdf')
  assert.equal(pdf.imported.safeParse(true).success, true)
  assert.equal(pdf.imported.safeParse(false).success, true)
  assert.equal(pdf.imported.safeParse(null).success, false)
  assert.equal(pdf.shared_at.safeParse(null).success, true)
  assert.equal(pdf.shared_at.safeParse('2030-01-02T03:04:05.000Z').success, true)
  assert.equal(pdf.shared_by_id.safeParse(null).success, true)
  assert.equal(pdf.shared_by_id.safeParse(ID).success, true)
  assert.equal(pdf.shared_by_id.safeParse('not-an-id').success, false)
})

test('the staff row names every key and takes the three share fields from the Pdf row', () => {
  const staff = shape('OrderDocument')
  const pdf = shape('Pdf')
  assert.deepEqual(Object.keys(staff).sort(), STAFF_KEYS)
  for (const key of ['imported', 'shared_at', 'shared_by_id']) {
    assert.equal(staff[key], pdf[key], `${key} is not the Pdf field`)
  }
  assert.equal(staff.created_by_id, pdf.created_by_id)
})

test('the staff row is strict', () => {
  assert.equal(accepts('OrderDocument', staffRow), true)
  assert.equal(
    accepts('OrderDocument', {
      ...staffRow,
      shared_at: '2030-01-02T03:04:05.000Z',
      shared_by_id: ID,
    }),
    true
  )
  assert.equal(accepts('OrderDocument', { ...staffRow, extra: 1 }), false)
  for (const key of STAFF_KEYS) {
    const { [key]: _gone, ...without } = staffRow as Record<string, unknown>
    assert.equal(accepts('OrderDocument', without), false, `a row with no ${key} was accepted`)
  }
  assert.equal(accepts('OrderDocument', { ...staffRow, imported: 'yes' }), false)
  assert.equal(accepts('OrderDocument', { ...staffRow, imported: null }), false)
})

test('the customer row names no staff key, takes imported from the Pdf row and is strict', () => {
  const customer = shape('CustomerOrderDocument')
  assert.deepEqual(Object.keys(customer).sort(), CUSTOMER_KEYS)
  assert.equal(customer.imported, shape('Pdf').imported)

  assert.equal(accepts('CustomerOrderDocument', customerRow), true)
  for (const key of ['created_by_id', 'shared_at', 'shared_by_id']) {
    assert.equal(
      accepts('CustomerOrderDocument', { ...customerRow, [key]: null }),
      false,
      `a customer row with ${key} was accepted`
    )
  }
  assert.equal(accepts('CustomerOrderDocument', { ...customerRow, extra: 1 }), false)
  for (const key of CUSTOMER_KEYS) {
    const { [key]: _gone, ...without } = customerRow as Record<string, unknown>
    assert.equal(
      accepts('CustomerOrderDocument', without),
      false,
      `a row with no ${key} was accepted`
    )
  }
})

test('the share body is one strict boolean', () => {
  assert.deepEqual(Object.keys(shape('ImportShareBody')), ['shared'])
  assert.equal(accepts('ImportShareBody', { shared: true }), true)
  assert.equal(accepts('ImportShareBody', { shared: false }), true)
  for (const body of [
    {},
    { shared: 'true' },
    { shared: 1 },
    { shared: null },
    { shared: true, extra: 1 },
    { extra: true },
    [],
    null,
  ]) {
    assert.equal(accepts('ImportShareBody', body), false, JSON.stringify(body))
  }
})
