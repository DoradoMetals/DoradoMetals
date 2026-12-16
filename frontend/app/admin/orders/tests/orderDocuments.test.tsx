import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as client from '@dorado/client'
import { OrderDocument } from '@dorado/contracts'

import * as api from '../_api'
import { OrderDocuments } from '../_components'
import { ID_B, desktop, stubApi } from './fixtures'

const mocks = vi.hoisted(() => ({
  kindDownload: vi.fn(),
  importDownload: vi.fn(),
  kindSend: vi.fn(),
  importSend: vi.fn(),
  upload: vi.fn(),
}))

vi.mock('@dorado/client', async (original) => {
  const hook = (spy: ReturnType<typeof vi.fn>) => () => ({
    mutate: spy,
    mutateAsync: spy,
    isPending: false,
  })
  return {
    ...(await original<typeof import('@dorado/client')>()),
    downloadOrderDocument: mocks.kindDownload,
    downloadOrderImport: mocks.importDownload,
    useSendOrderDocument: hook(mocks.kindSend),
    useSendOrderImport: hook(mocks.importSend),
    useImportOrderDocument: hook(mocks.upload),
  }
})

const ORDER = ID_B
const PDF_STORED = '00000000-0000-4000-8000-0000000000d1'
const PDF_MANIFEST = '00000000-0000-4000-8000-0000000000d2'
const PDF_FIRST = '00000000-0000-4000-8000-0000000000d3'
const PDF_SECOND = '00000000-0000-4000-8000-0000000000d4'
const PDF_NEWEST = '00000000-0000-4000-8000-0000000000d5'
const PDF_SALE = '00000000-0000-4000-8000-0000000000d6'
const PDF_QUOTE = '00000000-0000-4000-8000-0000000000d7'
const STAFF = '00000000-0000-4000-8000-0000000000e1'

const KIND_BLOB = new Blob(['kind'], { type: 'application/pdf' })
const IMPORT_BLOB = new Blob(['import'], { type: 'application/pdf' })

const row = (over: Partial<OrderDocument>): OrderDocument =>
  OrderDocument.parse({
    kind: 'invoice',
    name: 'Invoice',
    available: true,
    pdf_id: null,
    size_bytes: null,
    created_at: null,
    created_by_id: null,
    imported: false,
    shared_at: null,
    shared_by_id: null,
    ...over,
  })

const imported = (pdf_id: string, size_bytes: number, over: Partial<OrderDocument> = {}) =>
  row({
    pdf_id,
    size_bytes,
    created_at: '2026-09-03T10:00:00Z',
    created_by_id: STAFF,
    imported: true,
    ...over,
  })

const invoice = row({ pdf_id: PDF_STORED, size_bytes: 2048, created_at: '2026-09-02T15:07:00Z' })
const manifest = row({
  kind: 'packing_list',
  name: 'Shipment Manifest',
  pdf_id: PDF_MANIFEST,
  size_bytes: 1024,
  created_at: '2026-09-02T15:08:00Z',
})
const firstImport = imported(PDF_FIRST, 4096)
const secondImport = imported(PDF_SECOND, 8192)
const salesInvoice = row({
  kind: 'sales_order_invoice',
  name: 'Sales Invoice',
  pdf_id: PDF_SALE,
  size_bytes: 3072,
  created_at: '2026-09-02T15:09:00Z',
})
const quoteEstimate = row({
  kind: 'assay_results',
  name: 'Quote Estimate',
  pdf_id: PDF_QUOTE,
  size_bytes: 5120,
  created_at: '2026-09-02T15:10:00Z',
})

const ORDER_DOCUMENTS = [
  ['Invoice', 'invoice'],
  ['Sales Invoice', 'sales_order_invoice'],
  ['Shipment Manifest', 'packing_list'],
  ['Return Shipment Manifest', 'return_packing_list'],
  ['Shipping Instructions', 'shipping_instructions'],
  ['Pickup Manifest', 'pickup_manifest'],
  ['Pickup Instructions', 'pickup_instructions'],
  ['Intake Receipt', 'intake_receipt'],
  ['Appointment Instructions', 'appointment_instructions'],
  ['Quote Estimate', 'assay_results'],
] as const

type Answer = Omit<OrderDocument, 'name'> & { name: string }

function mount(answer: Answer[] | ((url: URL) => Answer[])) {
  stubApi({ [`GET /orders/${ORDER}/documents`]: answer })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <OrderDocuments orderId={ORDER} />
    </QueryClientProvider>
  )
  return queryClient
}

const rows = () => screen.getAllByRole('listitem')

const rowWith = (text: string): HTMLElement => {
  const found = new RegExp(`(?<!\\d)${text}`)
  const hit = rows().find((item) => found.test(item.textContent ?? ''))
  if (!hit) throw new Error(`no row holds "${text}"`)
  return hit
}

const sizes = () => rows().map((item) => /\d+ KB/.exec(item.textContent ?? '')?.[0])

const buttons = (item: HTMLElement) =>
  within(item)
    .queryAllByRole('button')
    .map((button) => button.getAttribute('aria-label'))
    .sort()

const firstArguments = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.map((call) => call[0])

const saved: string[] = []
let errors: MockInstance<typeof console.error>

const keyWarnings = () =>
  errors.mock.calls
    .map((call: unknown[]) => String(call[0]))
    .filter((text) => /\bkey\b/i.test(text))

beforeEach(() => {
  vi.clearAllMocks()
  desktop(true)
  mocks.kindDownload.mockResolvedValue(KIND_BLOB)
  mocks.importDownload.mockResolvedValue(IMPORT_BLOB)
  saved.length = 0
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    saved.push(this.download)
  })
  vi.spyOn(URL, 'createObjectURL')
  errors = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('a row key', () => {
  test('one kind row and two import rows of one kind render three rows and React logs no key warning', async () => {
    mount([invoice, firstImport, secondImport])
    expect(await screen.findAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByText('3 documents')).toBeTruthy()
    expect(keyWarnings()).toEqual([])
  })

  test('each row keeps its element when a new import row arrives above it', async () => {
    let reads = 0
    const queryClient = mount(() =>
      ++reads === 1
        ? [invoice, firstImport, secondImport]
        : [imported(PDF_NEWEST, 16384), invoice, firstImport, secondImport]
    )
    await screen.findAllByRole('listitem')
    const before = [rowWith('2 KB'), rowWith('4 KB'), rowWith('8 KB')]
    await queryClient.invalidateQueries()
    await waitFor(() => expect(rows()).toHaveLength(4))
    const after = [rowWith('2 KB'), rowWith('4 KB'), rowWith('8 KB')]
    before.forEach((element, index) => expect(after[index]).toBe(element))
    expect(keyWarnings()).toEqual([])
  })

  test('a kind row keeps its element when its pdf_id changes between two reads', async () => {
    let reads = 0
    const queryClient = mount(() =>
      ++reads === 1
        ? [invoice, manifest]
        : [{ ...invoice, pdf_id: PDF_NEWEST, size_bytes: 3072 }, manifest]
    )
    await screen.findAllByRole('listitem')
    const before = rowWith('Invoice')
    expect(sizes()).toEqual(['2 KB', '1 KB'])
    await queryClient.invalidateQueries()
    await waitFor(() => expect(sizes()).toEqual(['3 KB', '1 KB']))
    expect(rowWith('Invoice')).toBe(before)
    expect(keyWarnings()).toEqual([])
  })
})

describe('download on an import row', () => {
  test('calls the import download with the order id and its pdf_id, and saves the blob as <name>.pdf', async () => {
    mount([invoice, firstImport, secondImport])
    await screen.findAllByRole('listitem')
    fireEvent.click(within(rowWith('4 KB')).getByRole('button', { name: 'Download Invoice' }))
    await waitFor(() => expect(saved).toEqual(['Invoice.pdf']))
    expect(mocks.importDownload).toHaveBeenCalledTimes(1)
    expect(mocks.importDownload).toHaveBeenCalledWith(ORDER, PDF_FIRST)
    expect(mocks.kindDownload).not.toHaveBeenCalled()
    expect(URL.createObjectURL).toHaveBeenCalledWith(IMPORT_BLOB)
  })

  test('on the second of two import rows of one kind calls the import download with the second pdf_id', async () => {
    mount([invoice, firstImport, secondImport])
    await screen.findAllByRole('listitem')
    fireEvent.click(within(rowWith('8 KB')).getByRole('button', { name: 'Download Invoice' }))
    await waitFor(() => expect(saved).toEqual(['Invoice.pdf']))
    expect(mocks.importDownload).toHaveBeenCalledTimes(1)
    expect(mocks.importDownload).toHaveBeenCalledWith(ORDER, PDF_SECOND)
    expect(mocks.kindDownload).not.toHaveBeenCalled()
  })
})

describe('send on an import row', () => {
  test.each([
    ['first', PDF_FIRST, '4 KB'],
    ['second', PDF_SECOND, '8 KB'],
  ])(
    'on the %s import row calls the import send with its pdf_id and not the kind send',
    async (_position, pdf_id, size) => {
      mount([invoice, firstImport, secondImport])
      await screen.findAllByRole('listitem')
      fireEvent.click(within(rowWith(size)).getByRole('button', { name: 'Send Invoice' }))
      expect(firstArguments(mocks.importSend)).toEqual([pdf_id])
      expect(mocks.kindSend).not.toHaveBeenCalled()
    }
  )
})

describe('an import row of a sale invoice', () => {
  test('downloads and sends by its pdf_id and saves the blob as Sales Invoice.pdf', async () => {
    mount([
      salesInvoice,
      imported(PDF_FIRST, 4096, { kind: 'sales_order_invoice', name: 'Sales Invoice' }),
    ])
    expect(await screen.findAllByRole('listitem')).toHaveLength(2)
    const second = within(rowWith('4 KB'))
    fireEvent.click(second.getByRole('button', { name: 'Download Sales Invoice' }))
    fireEvent.click(second.getByRole('button', { name: 'Send Sales Invoice' }))
    await waitFor(() => expect(saved).toEqual(['Sales Invoice.pdf']))
    expect(mocks.importDownload).toHaveBeenCalledWith(ORDER, PDF_FIRST)
    expect(firstArguments(mocks.importSend)).toEqual([PDF_FIRST])
    expect(mocks.kindDownload).not.toHaveBeenCalled()
    expect(mocks.kindSend).not.toHaveBeenCalled()
  })
})

describe('import rows of two kinds', () => {
  test('download and send on the second row use the second pdf_id and not the kind calls', async () => {
    mount([
      firstImport,
      imported(PDF_SECOND, 8192, { kind: 'packing_list', name: 'Shipment Manifest' }),
    ])
    expect(await screen.findAllByRole('listitem')).toHaveLength(2)
    const second = within(rowWith('8 KB'))
    fireEvent.click(second.getByRole('button', { name: 'Download Shipment Manifest' }))
    fireEvent.click(second.getByRole('button', { name: 'Send Shipment Manifest' }))
    await waitFor(() => expect(saved).toEqual(['Shipment Manifest.pdf']))
    expect(mocks.importDownload).toHaveBeenCalledTimes(1)
    expect(mocks.importDownload).toHaveBeenCalledWith(ORDER, PDF_SECOND)
    expect(firstArguments(mocks.importSend)).toEqual([PDF_SECOND])
    expect(mocks.kindDownload).not.toHaveBeenCalled()
    expect(mocks.kindSend).not.toHaveBeenCalled()
    expect(keyWarnings()).toEqual([])
  })
})

describe('download and send on a kind row', () => {
  test.each([
    ['Invoice', 'invoice', '2 KB'],
    ['Shipment Manifest', 'packing_list', '1 KB'],
  ])(
    'download on the %s row calls the kind download with its kind and saves <name>.pdf',
    async (name, kind, size) => {
      mount([invoice, manifest, firstImport])
      await screen.findAllByRole('listitem')
      fireEvent.click(within(rowWith(size)).getByRole('button', { name: `Download ${name}` }))
      await waitFor(() => expect(saved).toEqual([`${name}.pdf`]))
      expect(mocks.kindDownload).toHaveBeenCalledTimes(1)
      expect(mocks.kindDownload).toHaveBeenCalledWith(ORDER, kind)
      expect(mocks.importDownload).not.toHaveBeenCalled()
      expect(URL.createObjectURL).toHaveBeenCalledWith(KIND_BLOB)
    }
  )

  test.each([
    ['Invoice', 'invoice', '2 KB'],
    ['Shipment Manifest', 'packing_list', '1 KB'],
  ])(
    'send on the %s row calls the kind send with its kind and not the import send',
    async (name, kind, size) => {
      mount([invoice, manifest, firstImport])
      await screen.findAllByRole('listitem')
      fireEvent.click(within(rowWith(size)).getByRole('button', { name: `Send ${name}` }))
      expect(firstArguments(mocks.kindSend)).toEqual([kind])
      expect(mocks.importSend).not.toHaveBeenCalled()
    }
  )

  test.each([
    ['Sales Invoice', 'sales_order_invoice', '3 KB'],
    ['Quote Estimate', 'assay_results', '5 KB'],
  ])(
    'download on the %s row calls the kind download with its kind and saves <name>.pdf',
    async (name, kind, size) => {
      mount([invoice, salesInvoice, quoteEstimate])
      await screen.findAllByRole('listitem')
      fireEvent.click(within(rowWith(size)).getByRole('button', { name: `Download ${name}` }))
      await waitFor(() => expect(saved).toEqual([`${name}.pdf`]))
      expect(mocks.kindDownload).toHaveBeenCalledTimes(1)
      expect(mocks.kindDownload).toHaveBeenCalledWith(ORDER, kind)
      expect(mocks.importDownload).not.toHaveBeenCalled()
    }
  )

  test.each([
    ['Sales Invoice', 'sales_order_invoice', '3 KB'],
    ['Quote Estimate', 'assay_results', '5 KB'],
  ])(
    'send on the %s row calls the kind send with its kind and not the import send',
    async (name, kind, size) => {
      mount([invoice, salesInvoice, quoteEstimate])
      await screen.findAllByRole('listitem')
      fireEvent.click(within(rowWith(size)).getByRole('button', { name: `Send ${name}` }))
      expect(firstArguments(mocks.kindSend)).toEqual([kind])
      expect(mocks.importSend).not.toHaveBeenCalled()
    }
  )

  test('import on a Quote Estimate row that is not available uploads the chosen file under its kind', async () => {
    mount([row({ kind: 'assay_results', name: 'Quote Estimate', available: false }), invoice])
    await screen.findAllByRole('listitem')
    fireEvent.click(screen.getByRole('button', { name: 'Import Quote Estimate' }))
    const file = new File(['%PDF'], 'quote.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('Import document'), { target: { files: [file] } })
    expect(mocks.upload).toHaveBeenCalledTimes(1)
    expect(mocks.upload.mock.calls[0]?.[0].kind).toBe('assay_results')
    expect(mocks.upload.mock.calls[0]?.[0].file).toBe(file)
  })

  test('import on a kind row that is not available uploads the chosen file under its kind', async () => {
    mount([row({ available: false }), manifest])
    await screen.findAllByRole('listitem')
    fireEvent.click(screen.getByRole('button', { name: 'Import Invoice' }))
    const file = new File(['%PDF'], 'invoice.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('Import document'), { target: { files: [file] } })
    expect(mocks.upload).toHaveBeenCalledTimes(1)
    expect(mocks.upload.mock.calls[0]?.[0].kind).toBe('invoice')
    expect(mocks.upload.mock.calls[0]?.[0].file).toBe(file)
  })
})

describe('the import action', () => {
  test('an import row shows no import action', async () => {
    mount([invoice, firstImport])
    await screen.findAllByRole('listitem')
    expect(within(rowWith('4 KB')).queryByRole('button', { name: /^Import/ })).toBeNull()
  })

  test('an import row that is not available shows no import action', async () => {
    mount([imported(PDF_FIRST, 4096, { available: false })])
    expect(await screen.findAllByRole('listitem')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Import Invoice' })).toBeNull()
  })

  test('a kind row that is not available shows it and one that is available does not', async () => {
    mount([row({ available: false }), manifest])
    await screen.findAllByRole('listitem')
    expect(
      within(rowWith('Not yet available')).getByRole('button', { name: 'Import Invoice' })
    ).toBeTruthy()
    expect(within(rowWith('1 KB')).queryByRole('button', { name: /^Import/ })).toBeNull()
  })

  test('a kind row that is not available and an import row of its kind each act on their own row', async () => {
    mount([row({ available: false }), firstImport])
    expect(await screen.findAllByRole('listitem')).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Import Invoice' })).toHaveLength(1)
    expect(
      within(rowWith('Not yet available')).getByRole('button', { name: 'Import Invoice' })
    ).toBeTruthy()
    const imports = within(rowWith('4 KB'))
    expect(imports.queryByRole('button', { name: /^Import/ })).toBeNull()
    fireEvent.click(imports.getByRole('button', { name: 'Download Invoice' }))
    fireEvent.click(imports.getByRole('button', { name: 'Send Invoice' }))
    await waitFor(() => expect(saved).toEqual(['Invoice.pdf']))
    expect(mocks.importDownload).toHaveBeenCalledWith(ORDER, PDF_FIRST)
    expect(firstArguments(mocks.importSend)).toEqual([PDF_FIRST])
    expect(mocks.kindDownload).not.toHaveBeenCalled()
    expect(mocks.kindSend).not.toHaveBeenCalled()
    expect(keyWarnings()).toEqual([])
  })
})

describe('the rows', () => {
  test('keep the order of the answer', async () => {
    mount([secondImport, manifest, firstImport, invoice])
    await screen.findAllByRole('listitem')
    expect(sizes()).toEqual(['8 KB', '1 KB', '4 KB', '2 KB'])
  })

  test('leave out a row whose name the component library does not know, imported or not', async () => {
    const unlisted = (document: OrderDocument): Answer => ({
      ...document,
      name: 'Unlisted Document',
    })
    mount([
      invoice,
      unlisted(row({ kind: 'lot_manifest', pdf_id: PDF_MANIFEST, size_bytes: 1024 })),
      unlisted(imported(PDF_FIRST, 4096, { kind: 'lot_manifest' })),
      secondImport,
    ])
    expect(await screen.findAllByRole('listitem')).toHaveLength(2)
    expect(sizes()).toEqual(['2 KB', '8 KB'])
    expect(screen.queryByText('Unlisted Document')).toBeNull()
    expect(screen.getByText('2 documents')).toBeTruthy()
  })

  test('render a row named Sales Invoice and a row named Quote Estimate', async () => {
    mount([salesInvoice, quoteEstimate])
    expect(await screen.findAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('Sales Invoice')).toBeTruthy()
    expect(screen.getByText('Quote Estimate')).toBeTruthy()
    expect(screen.getByText('2 documents')).toBeTruthy()
    expect(sizes()).toEqual(['3 KB', '5 KB'])
  })

  test('render those two rows among the other rows, in the order of the answer', async () => {
    mount([invoice, salesInvoice, manifest, quoteEstimate])
    expect(await screen.findAllByRole('listitem')).toHaveLength(4)
    expect(sizes()).toEqual(['2 KB', '3 KB', '1 KB', '5 KB'])
    expect(screen.getByText('4 documents')).toBeTruthy()
    expect(keyWarnings()).toEqual([])
  })

  test('render one row for each of the ten names an order document can carry', async () => {
    mount(ORDER_DOCUMENTS.map(([name, kind]) => row({ kind, name })))
    expect(await screen.findAllByRole('listitem')).toHaveLength(ORDER_DOCUMENTS.length)
    expect(screen.getByText('10 documents')).toBeTruthy()
    for (const [name] of ORDER_DOCUMENTS) {
      expect(screen.getByText(name)).toBeTruthy()
    }
    expect(keyWarnings()).toEqual([])
  })

  test('show a Sales Invoice row that is not available with an import action and no download', async () => {
    mount([row({ kind: 'sales_order_invoice', name: 'Sales Invoice', available: false })])
    expect(await screen.findAllByRole('listitem')).toHaveLength(1)
    expect(buttons(rowWith('Not yet available'))).toEqual(['Import Sales Invoice'])
  })

  test('offer a download and a send on an available row, and no share control', async () => {
    mount([invoice, firstImport])
    await screen.findAllByRole('listitem')
    expect(buttons(rowWith('2 KB'))).toEqual(['Download Invoice', 'Send Invoice'])
    expect(buttons(rowWith('4 KB'))).toEqual(['Download Invoice', 'Send Invoice'])
    expect(screen.queryAllByRole('button', { name: /share/i })).toEqual([])
  })
})

describe('the route API folder', () => {
  test.each([
    'downloadOrderDocument',
    'downloadOrderImport',
    'useSendOrderDocument',
    'useSendOrderImport',
  ] as const)('exports %s', (name) => {
    expect(Object.values(api)).toContain(client[name])
  })

  test('is the only way the component reaches @dorado/client', () => {
    const source = readFileSync(
      path.join(import.meta.dirname, '..', '_components', 'OrderDocuments.tsx'),
      'utf8'
    )
    expect(source).toMatch(/from\s+['"]\.\.\/_api['"]/)
    expect(source).not.toMatch(/from\s+['"]@dorado\/client/)
  })
})
