import { test } from 'vitest'
import assert from 'node:assert/strict'
import * as contracts from '@dorado/contracts'
import {
  CustomerOrderDocument,
  OrderDocument,
  RefiningDocument,
  RefiningOrderDocument,
  type ImportedDocument,
  type PdfKind,
} from '@dorado/contracts'
import * as rules from '#orders/rules.ts'

const NAMES = [
  'Appointment Instructions',
  'Intake Receipt',
  'Invoice',
  'Pickup Instructions',
  'Pickup Manifest',
  'Quote Estimate',
  'Return Shipment Manifest',
  'Sales Invoice',
  'Shipment Manifest',
  'Shipping Instructions',
]

const NOT_NAMES = [
  'Assay Results',
  'Refiner Invoice',
  'Lot Manifest',
  'Settlement',
  'Sales invoice',
  'invoice',
  'packing_list',
  'Unlisted Document',
  '',
]

const REFINER_NAMES = ['Refiner Invoice', 'Packing List', 'Settlement', 'Lot Manifest']

type NameList = {
  options: readonly string[]
  safeParse: (value: unknown) => { success: boolean }
}

function declared(): NameList {
  const found = (contracts as Record<string, unknown>).OrderDocumentName
  assert.ok(found, 'OrderDocumentName is not exported by @dorado/contracts')
  return found as NameList
}

const row = (name: string) => ({
  kind: 'invoice',
  name,
  available: true,
  pdf_id: null,
  size_bytes: null,
  created_at: null,
  created_by_id: null,
  imported: false,
  shared_at: null,
  shared_by_id: null,
})

const customerRow = (name: string) => {
  const { created_by_id: _creator, shared_at: _shared, shared_by_id: _sharer, ...rest } = row(name)
  return rest
}

const refinerRow = (name: string) => {
  const { imported: _imported, shared_at: _shared, shared_by_id: _sharer, ...rest } = row(name)
  return rest
}

const CATEGORIES = ['SHIPMENT', 'PICKUP', 'DIRECT', 'DROPOFF', null, 'UNLISTED']
const DIRECTIONS = ['purchase', 'sale', null]

const lists = (imports: ImportedDocument[] = []) =>
  DIRECTIONS.flatMap((direction) =>
    [false, true].flatMap((finalized) =>
      CATEGORIES.map((category) => rules.documentsFor(category, direction, finalized, [], imports))
    )
  )

const NAMED: [PdfKind, string][] = [
  ['invoice', 'Invoice'],
  ['sales_order_invoice', 'Sales Invoice'],
  ['packing_list', 'Shipment Manifest'],
  ['return_packing_list', 'Return Shipment Manifest'],
  ['shipping_instructions', 'Shipping Instructions'],
  ['pickup_manifest', 'Pickup Manifest'],
  ['pickup_instructions', 'Pickup Instructions'],
  ['intake_receipt', 'Intake Receipt'],
  ['appointment_instructions', 'Appointment Instructions'],
  ['assay_results', 'Quote Estimate'],
]

const IMPORT_PDF = '00000000-0000-4000-8000-0000000000d1'

const UNNAMED: PdfKind[] = ['settlement', 'lot_manifest', 'rate_sheet', 'lead_document']

const anImport = (kind: PdfKind, pdf_id = 'import-1'): ImportedDocument => ({
  kind,
  pdf_id,
  size_bytes: 1024,
  created_at: '2026-09-03T10:00:00Z',
  created_by_id: null,
  imported: true,
  shared_at: null,
  shared_by_id: null,
  available: true,
})

test('OrderDocumentName holds the ten names an order document can carry', () => {
  assert.deepEqual([...declared().options].sort(), NAMES)
})

test('OrderDocumentName parses each of its ten names and refuses any other string', () => {
  const names = declared()
  for (const name of NAMES) {
    assert.equal(names.safeParse(name).success, true, `"${name}" was refused`)
  }
  for (const name of NOT_NAMES) {
    assert.equal(names.safeParse(name).success, false, `"${name}" was accepted`)
  }
})

test('OrderDocumentName refuses a value that is not a string', () => {
  const names = declared()
  for (const value of [null, undefined, 0, ['Invoice'], { name: 'Invoice' }]) {
    assert.equal(names.safeParse(value).success, false)
  }
})

test('an order document accepts a row named from the ten and refuses a row named otherwise', () => {
  for (const name of NAMES) {
    assert.equal(OrderDocument.safeParse(row(name)).success, true, `"${name}" was refused`)
  }
  for (const name of NOT_NAMES) {
    assert.equal(OrderDocument.safeParse(row(name)).success, false, `"${name}" was accepted`)
  }
})

test('a customer order document takes the same ten names', () => {
  for (const name of NAMES) {
    assert.equal(
      CustomerOrderDocument.safeParse(customerRow(name)).success,
      true,
      `"${name}" was refused`
    )
  }
  for (const name of NOT_NAMES) {
    assert.equal(
      CustomerOrderDocument.safeParse(customerRow(name)).success,
      false,
      `"${name}" was accepted`
    )
  }
})

test('a refiner order document keeps the names of the refiner documents table', () => {
  for (const name of REFINER_NAMES) {
    assert.equal(
      RefiningOrderDocument.safeParse(refinerRow(name)).success,
      true,
      `"${name}" was refused`
    )
  }
})

test('the name of a refiner order document is the name of the refining documents row', () => {
  assert.equal(RefiningOrderDocument.shape.name, RefiningDocument.shape.name)
})

test('every row of every list of a purchase order and of a sale is named from the ten', () => {
  const names = declared()
  const all = lists().flat()
  assert.ok(all.length > 0)
  for (const document of all) {
    assert.equal(names.safeParse(document.name).success, true, `${document.kind}: ${document.name}`)
  }
})

test('the lists of a purchase order and of a sale together give each of the ten names and no other', () => {
  const given = new Set(
    lists()
      .flat()
      .map((document) => document.name)
  )
  assert.deepEqual([...given].sort(), [...declared().options].sort())
})

test('an import of a kind that has a name is listed under a name from the ten, in every list', () => {
  const names = declared()
  const imports = NAMED.map(([kind]) => anImport(kind))
  for (const documents of lists(imports)) {
    const imported = documents.filter((document) => document.imported)
    assert.deepEqual(
      imported.map((document) => document.kind),
      NAMED.map(([kind]) => kind)
    )
    for (const document of imported) {
      assert.equal(
        names.safeParse(document.name).success,
        true,
        `${document.kind}: ${document.name}`
      )
    }
  }
})

test('an import of each kind that has a name is listed under that name with its own pdf_id', () => {
  const imports = NAMED.map(([kind]) => anImport(kind, `import-${kind}`))
  const imported = rules
    .documentsFor('SHIPMENT', 'purchase', true, [], imports)
    .filter((document) => document.imported)
  assert.equal(imported.length, NAMED.length)
  for (const [kind, name] of NAMED) {
    const found = imported.find((document) => document.pdf_id === `import-${kind}`)
    assert.ok(found, `the import of ${kind} was not listed`)
    assert.equal(found.kind, kind)
    assert.equal(found.name, name)
    assert.equal(found.imported, true)
  }
})

test('a listed import row parses as an OrderDocument, and its customer form as a CustomerOrderDocument', () => {
  for (const [kind] of NAMED) {
    const rows = rules.documentsFor('SHIPMENT', 'purchase', true, [], [anImport(kind, IMPORT_PDF)])
    const staff = rows.filter((document) => document.imported)
    assert.equal(staff.length, 1, `${kind} import`)
    assert.equal(OrderDocument.safeParse(staff[0]).success, true, `${kind} import row`)
    const customer = rules.documentsForCustomer(rows).filter((document) => document.imported)
    assert.equal(customer.length, 1, `${kind} customer import`)
    assert.equal(
      CustomerOrderDocument.safeParse(customer[0]).success,
      true,
      `${kind} customer import row`
    )
  }
})

test('every row the lists give parses as an OrderDocument, and as a CustomerOrderDocument for a customer', () => {
  for (const documents of lists()) {
    for (const document of documents) {
      assert.equal(OrderDocument.safeParse(document).success, true, `${document.kind} row`)
    }
    for (const document of rules.documentsForCustomer(documents)) {
      assert.equal(
        CustomerOrderDocument.safeParse(document).success,
        true,
        `${document.kind} customer row`
      )
    }
  }
})

test('no row is named by its kind, with an import of every kind in the answer', () => {
  const kinds: PdfKind[] = [...UNNAMED, 'invoice', 'sales_order_invoice', 'assay_results']
  for (const document of lists(kinds.map((kind) => anImport(kind))).flat()) {
    assert.notEqual(document.name, document.kind)
  }
})

test('an import of a kind with no name is left out and an import of a kind with a name is listed', () => {
  const rows = rules.documentsFor(
    'SHIPMENT',
    'purchase',
    true,
    [],
    [anImport('lot_manifest', 'import-lot'), anImport('invoice', 'import-invoice')]
  )
  assert.deepEqual(
    rows.filter((document) => document.imported).map((d) => [d.kind, d.name, d.pdf_id]),
    [['invoice', 'Invoice', 'import-invoice']]
  )
  assert.equal(
    rows.some((document) => document.kind === 'lot_manifest'),
    false
  )
  assert.equal(
    rows.some((document) => String(document.name) === String(document.kind)),
    false
  )
})

test('the customer list leaves out an import of a kind with no name the same way', () => {
  const rows = rules.documentsForCustomer(
    rules.documentsFor(
      'SHIPMENT',
      'purchase',
      true,
      [],
      [anImport('lot_manifest', 'import-lot'), anImport('invoice', 'import-invoice')]
    )
  )
  assert.deepEqual(
    rows.filter((document) => document.imported).map((d) => [d.kind, d.name, d.pdf_id]),
    [['invoice', 'Invoice', 'import-invoice']]
  )
  assert.equal(
    rows.some((document) => document.kind === 'lot_manifest'),
    false
  )
  assert.equal(
    rows.some((document) => String(document.name) === String(document.kind)),
    false
  )
})

test('an import of any kind the map does not name is left out of every list', () => {
  for (const kind of UNNAMED) {
    for (const documents of lists([anImport(kind)])) {
      assert.equal(
        documents.some((document) => document.imported),
        false,
        `an import of ${kind} was listed`
      )
    }
  }
})
