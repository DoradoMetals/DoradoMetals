import * as orders from '#orders/service.ts'
import * as refining from '#refining/service.ts'
import * as emails from '#documents/emails/service.ts'
import * as inputs from '#documents/pdfs/order-inputs.ts'
import * as pdfService from '#documents/pdfs/service.ts'
import * as rules from '#documents/pdfs/rules.ts'
import {
  latestForRefining,
  latestPdf,
  persistPdf,
  setShared,
  storeUpload,
} from '#documents/pdfs/store.ts'
import { storedBytes } from '#documents/pdfs/serve.ts'
import type { StoredReader } from '#documents/pdfs/serve.ts'
import type { OrderDocument, PdfKind, RefiningOrderDocument } from '@dorado/contracts'

async function rendered(kind: PdfKind, order_id: string): Promise<Uint8Array | null> {
  if (kind === 'packing_list') {
    return await pdfService.generatePackingList(await inputs.packingListInputs(order_id))
  }
  if (kind === 'return_packing_list') {
    return await pdfService.generateReturnPackingList(
      await inputs.returnPackingListInputs(order_id)
    )
  }
  if (kind === 'invoice' || kind === 'sales_order_invoice') {
    return await pdfService.generateInvoice(await inputs.invoiceInputs(order_id))
  }
  if (kind === 'pickup_manifest') {
    return await pdfService.generatePickupManifest(await inputs.pickupManifestInputs(order_id))
  }
  if (kind === 'intake_receipt') {
    return await pdfService.generateIntakeReceipt(await inputs.intakeReceiptInputs(order_id))
  }
  if (kind === 'shipping_instructions') {
    return await pdfService.generateShippingInstructions(await inputs.referenceInputs(order_id))
  }
  if (kind === 'pickup_instructions') {
    return await pdfService.generatePickupInstructions(await inputs.referenceInputs(order_id))
  }
  if (kind === 'appointment_instructions') {
    return await pdfService.generateAppointmentInstructions(await inputs.referenceInputs(order_id))
  }
  if (kind === 'assay_results') {
    return await pdfService.generateQuoteEstimate(await inputs.quoteEstimateInputs(order_id))
  }
  return null
}

async function kindRow(order_id: string, kind: PdfKind): Promise<OrderDocument | undefined> {
  return (await orders.documentsFor(order_id, false)).find(
    (row) => !row.imported && row.kind === kind
  )
}

export async function sendOrderDocument(order_id: string, kind: PdfKind): Promise<OrderDocument> {
  const document = await kindRow(order_id, kind)
  rules.assertDocumentAvailable(document, kind)
  await emails.requireAddressee(order_id)
  const fresh = await rendered(document.kind, order_id)
  if (fresh) {
    const pdf_id = await persistPdf(document.kind, order_id, fresh)
    await emails.sendDocument(order_id, document.name, fresh, pdf_id)
    return document
  }
  const stored = document.pdf_id ? await latestPdf(document.kind, order_id) : null
  const bytes = stored ? await storedBytes(stored) : null
  rules.assertRendered(bytes, document.name)
  await emails.sendDocument(order_id, document.name, bytes, stored?.id ?? null)
  return document
}

export async function importOrderDocument(
  order_id: string,
  kind: PdfKind,
  bytes: Uint8Array | null
): Promise<OrderDocument> {
  rules.assertUpload(bytes)
  rules.assertDocumentOffered(await kindRow(order_id, kind), kind)
  const pdf_id = await storeUpload(kind, order_id, null, bytes)
  const written = (await orders.documentsFor(order_id, true)).find((row) => row.pdf_id === pdf_id)
  rules.assertDocumentOffered(written, kind)
  return written
}

export async function importRefiningDocument(
  refining_order_id: string,
  kind: PdfKind,
  bytes: Uint8Array | null
): Promise<RefiningOrderDocument> {
  rules.assertUpload(bytes)
  rules.assertDocumentOffered(
    (await refining.documentsFor(refining_order_id)).find((row) => row.kind === kind),
    kind
  )
  await storeUpload(kind, null, refining_order_id, bytes)
  const written = (await refining.documentsFor(refining_order_id)).find((row) => row.kind === kind)
  rules.assertDocumentAvailable(written, kind)
  return written
}

export async function downloadOrderDocument(
  order_id: string,
  kind: PdfKind,
  storage?: StoredReader
): Promise<Uint8Array> {
  const document = await kindRow(order_id, kind)
  rules.assertDocumentAvailable(document, kind)
  const fresh = await rendered(kind, order_id)
  if (fresh) return fresh
  const stored = document.pdf_id ? await latestPdf(kind, order_id) : null
  const bytes = stored ? await storedBytes(stored, storage) : null
  rules.assertRendered(bytes, document.name)
  return bytes
}

export async function downloadRefiningDocument(
  refining_order_id: string,
  kind: PdfKind,
  storage?: StoredReader
): Promise<Uint8Array> {
  const document = (await refining.documentsFor(refining_order_id)).find((row) => row.kind === kind)
  rules.assertDocumentAvailable(document, kind)
  const stored = document.pdf_id ? await latestForRefining(kind, refining_order_id) : null
  const bytes = stored ? await storedBytes(stored, storage) : null
  rules.assertRendered(bytes, document.name)
  return bytes
}

async function listedImport(
  order_id: string,
  pdf_id: string,
  staff: boolean
): Promise<OrderDocument> {
  const document = (await orders.documentsFor(order_id, staff)).find(
    (row) => row.imported && row.pdf_id === pdf_id
  )
  rules.assertListedImport(document)
  return document
}

export async function shareOrderImport(
  order_id: string,
  pdf_id: string,
  shared: boolean
): Promise<OrderDocument> {
  await listedImport(order_id, pdf_id, true)
  await setShared(pdf_id, order_id, shared)
  return await listedImport(order_id, pdf_id, true)
}

export async function downloadOrderImport(
  order_id: string,
  pdf_id: string,
  staff: boolean,
  storage?: StoredReader
): Promise<Uint8Array> {
  await listedImport(order_id, pdf_id, staff)
  return await pdfService.bytesOf(pdf_id, storage)
}

export async function sendOrderImport(order_id: string, pdf_id: string): Promise<OrderDocument> {
  const document = await listedImport(order_id, pdf_id, true)
  await emails.requireAddressee(order_id)
  const bytes = await pdfService.bytesOf(pdf_id)
  await emails.sendDocument(order_id, document.name, bytes, pdf_id)
  return document
}
