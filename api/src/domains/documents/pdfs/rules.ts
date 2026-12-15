import { Invalid, NotFound } from '#shared/errors.ts'
import type { OrderDocument, RefiningOrderDocument } from '@dorado/contracts'

export function assertOrder<T>(order: T | null | undefined, order_id: string): asserts order is T {
  if (!order) throw new NotFound(`no order ${order_id}`)
}

export function assertEntitled(
  entitled: boolean,
  order_id: string | null
): asserts order_id is string {
  if (!entitled || order_id === null) throw new NotFound(`no order ${order_id ?? ''}`)
}

export function assertAssetsDir(dir: string | null, searchedFrom: string): asserts dir is string {
  if (!dir) throw new Error(`no shared/assets directory above ${searchedFrom}`)
}

export function assertNotTestRun(isTest: boolean): void {
  if (isTest) {
    throw new Error('refusing to read real object storage during a test run - pass a StoredReader')
  }
}

export function assertChecksum(matches: boolean, checksum: string): void {
  if (!matches) throw new Error(`bytes do not match stored checksum ${checksum}`)
}

export function assertDocumentOffered<T extends RefiningOrderDocument>(
  document: T | undefined,
  kind: string
): asserts document is T {
  if (!document) throw new NotFound(`no ${kind} document on this order`)
}

export function assertDocumentAvailable<T extends RefiningOrderDocument>(
  document: T | undefined,
  kind: string
): asserts document is T {
  if (!document) throw new NotFound(`no ${kind} document on this order`)
  if (!document.available) {
    throw new Invalid(
      `the ${document.name} is not available yet - import a file for it, or finalize the order`
    )
  }
}

export function assertListedImport(
  document: OrderDocument | undefined
): asserts document is OrderDocument {
  if (!document) throw new NotFound('no such document on this order')
}

export function listedKind(kind: string): string {
  return kind === 'sales_order_invoice' ? 'invoice' : kind
}

export function assertServable(document: OrderDocument | undefined, kind: string): void {
  if (document && !document.available) {
    throw new Invalid(
      `the ${document.name} is not available yet - finalize the order before downloading ${kind}`
    )
  }
}

export function assertRendered(
  bytes: Uint8Array | null,
  name: string
): asserts bytes is Uint8Array {
  if (!bytes) throw new NotFound(`the ${name} could not be produced`)
}

export function assertUpload(bytes: Uint8Array | null | undefined): asserts bytes is Uint8Array {
  if (!bytes || bytes.length === 0) {
    throw new Invalid('the request carries no file - send it as multipart/form-data')
  }
}

export function assertQuotable(direction: string | null, order_id: string): void {
  if (direction !== 'purchase') throw new NotFound(`no quote estimate for sales order ${order_id}`)
}

export function assertStoredPdf<T>(row: T | null | undefined, pdf_id: string): asserts row is T {
  if (!row) throw new NotFound(`no pdf ${pdf_id}`)
}
