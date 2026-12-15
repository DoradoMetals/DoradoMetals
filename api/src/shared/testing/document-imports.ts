import request from 'supertest'
import type { PoolClient } from 'pg'
import { asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { aTag, anUnknownId } from '#shared/testing/builders/ids.ts'
import { aRefiningOrder, aUser, anOrder } from '#shared/testing/builders/index.ts'
import { checksumOf, remember } from '#shared/testing/uploaded-files.ts'

type App = Parameters<typeof request>[0]

export const STAFF_KEYS = [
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

export const CUSTOMER_KEYS = [
  'available',
  'created_at',
  'imported',
  'kind',
  'name',
  'pdf_id',
  'size_bytes',
]

export const REFINER_KEYS = [
  'available',
  'created_at',
  'created_by_id',
  'kind',
  'name',
  'pdf_id',
  'size_bytes',
]

export type Listed = {
  kind: string
  name: string
  available: boolean
  pdf_id: string | null
  size_bytes: number | null
  created_at: string | null
  created_by_id?: string | null
  imported: boolean
  shared_at?: string | null
  shared_by_id?: string | null
}

export type PdfState = {
  id: string
  kind: string
  order_id: string | null
  refining_order_id: string | null
  imported: boolean
  shared_at: Date | null
  shared_by_id: string | null
}

export const BOUNDARY = 'DORADO-TEST-BOUNDARY'

export const keysOf = (row: object): string[] => Object.keys(row).sort()

export const aPdfBody = (label: string): Buffer =>
  Buffer.concat([
    Buffer.from(`%PDF-1.4 ${label} ${aTag()} `),
    Buffer.from([0x00, 0xff, 0x7f, 0x41]),
  ])

export const multipart = (bytes: string | Buffer): Buffer =>
  Buffer.concat([
    Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="doc.pdf"\r\n` +
        `Content-Type: application/pdf\r\n\r\n`
    ),
    remember(bytes),
    Buffer.from(`\r\n--${BOUNDARY}--\r\n`),
  ])

export const importing = (app: App, order_id: string, kind: string, bytes: string | Buffer) =>
  request(app)
    .post(`/api/orders/${order_id}/documents/${kind}`)
    .set('content-type', `multipart/form-data; boundary=${BOUNDARY}`)
    .send(multipart(bytes))

export const documentsOf = async (app: App, order_id: string): Promise<Listed[]> => {
  const res = await request(app).get(`/api/orders/${order_id}/documents`)
  if (res.status !== 200) throw new Error(`the document list answered ${res.status}: ${res.text}`)
  return res.body
}

export const sharing = (app: App, order_id: string, pdf_id: string, body: unknown) =>
  request(app)
    .patch(`/api/orders/${order_id}/imports/${pdf_id}`)
    .send(body as object)

export const reading = (app: App, order_id: string, pdf_id: string) =>
  request(app)
    .get(`/api/orders/${order_id}/imports/${pdf_id}`)
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => done(null, Buffer.concat(chunks)))
    })

export const mailing = (app: App, order_id: string, pdf_id: string) =>
  request(app).post(`/api/orders/${order_id}/imports/${pdf_id}/send`).send({})

export async function pdfCount(c: PoolClient, order_id: string): Promise<number> {
  const { rows } = await c.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM media.pdfs WHERE order_id = $1',
    [order_id]
  )
  return rows[0]!.n
}

export async function stateOf(c: PoolClient, pdf_id: string): Promise<PdfState> {
  const { rows } = await c.query<PdfState>(
    `SELECT id, kind, order_id, refining_order_id, imported, shared_at, shared_by_id
       FROM media.pdfs WHERE id = $1`,
    [pdf_id]
  )
  return rows[0]!
}

export async function statesOf(c: PoolClient, ids: string[]): Promise<PdfState[]> {
  const { rows } = await c.query<PdfState>(
    `SELECT id, kind, order_id, refining_order_id, imported, shared_at, shared_by_id
       FROM media.pdfs WHERE id = ANY($1::uuid[]) ORDER BY id`,
    [ids]
  )
  return rows
}

export async function backdate(c: PoolClient, pdf_id: string, minutes = 5): Promise<void> {
  await c.query(
    `UPDATE media.pdfs SET created_at = created_at - make_interval(mins => $2::int) WHERE id = $1`,
    [pdf_id, minutes]
  )
}

export async function aGeneratedRow(
  c: PoolClient,
  order_id: string,
  kind: string,
  minutes_old = 0
): Promise<string> {
  const tag = aTag()
  const checksum = checksumOf(remember(aPdfBody('generated')))
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO media.pdfs (kind, order_id, path, size_bytes, checksum, created_at)
     VALUES ($1, $2, $3, 4096, $4, now() - make_interval(mins => $5::int))
     RETURNING id`,
    [kind, order_id, `pdfs/${order_id}/${kind}-${tag}.pdf`, checksum, minutes_old]
  )
  return rows[0]!.id
}

export type UnheldIds = {
  unknown: string
  foreign: string
  generated: string
  refiner: string
  replaced: string
}

// Five ids that name no listed import of the order.
export async function idsTheOrderDoesNotHold(
  app: App,
  c: PoolClient,
  order_id: string
): Promise<UnheldIds> {
  const other = await anOrder(c, await aUser(c), { direction: 'purchase' }).withLots(1)
  const refining = await aRefiningOrder(c, other)
  const generated = await aGeneratedRow(c, order_id, 'packing_list')
  return await asAdmin(TEST_ACTOR, async () => {
    const foreign = await importing(app, other.id, 'invoice', aPdfBody('foreign'))
    const refined = await request(app)
      .post(`/api/refining/orders/${refining.id}/documents/settlement`)
      .set('content-type', `multipart/form-data; boundary=${BOUNDARY}`)
      .send(multipart(aPdfBody('refiner')))
    const older = await importing(app, order_id, 'shipping_instructions', aPdfBody('replaced'))
    await backdate(c, older.body.pdf_id)
    await importing(app, order_id, 'shipping_instructions', aPdfBody('replacing'))
    return {
      unknown: anUnknownId(),
      foreign: foreign.body.pdf_id,
      generated,
      refiner: refined.body.pdf_id,
      replaced: older.body.pdf_id,
    }
  })
}

export async function anImportRow(
  c: PoolClient,
  order_id: string,
  kind: string,
  options: { minutes_old?: number; sharer?: string | null; shared?: boolean } = {}
): Promise<string> {
  const tag = aTag()
  const checksum = checksumOf(remember(aPdfBody('import')))
  const shared = options.shared === true
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO media.pdfs
       (kind, order_id, path, size_bytes, checksum, imported, created_at, shared_at, shared_by_id)
     VALUES ($1, $2, $3, 2048, $4, true, now() - make_interval(mins => $5::int),
             CASE WHEN $6::boolean THEN now() END,
             CASE WHEN $6::boolean THEN $7::uuid END)
     RETURNING id`,
    [
      kind,
      order_id,
      `pdfs/${order_id}/${kind}-${tag}.pdf`,
      checksum,
      options.minutes_old ?? 0,
      shared,
      options.sharer ?? null,
    ]
  )
  return rows[0]!.id
}

export async function kindOrder(c: PoolClient): Promise<string[]> {
  const { rows } = await c.query<{ label: string }>(
    `SELECT e.enumlabel AS label
       FROM pg_enum e
       JOIN pg_type t ON t.oid = e.enumtypid
       JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'media' AND t.typname = 'pdf_kind'
      ORDER BY e.enumsortorder`
  )
  return rows.map((row) => row.label)
}

export async function aMethodFor(
  c: PoolClient,
  direction: string,
  category: string
): Promise<string> {
  const held = await c.query<{ id: string }>(
    `SELECT id FROM fulfillments.methods
      WHERE direction = $1::orders.direction AND category = $2::fulfillments.category
      ORDER BY id LIMIT 1`,
    [direction, category]
  )
  if (held.rows[0]) return held.rows[0].id
  const tag = aTag()
  const made = await c.query<{ id: string }>(
    `INSERT INTO fulfillments.methods (type, label, direction, category)
     VALUES ($1, $1, $2::orders.direction, $3::fulfillments.category)
     RETURNING id`,
    [`TEST ${tag}`, direction, category]
  )
  return made.rows[0]!.id
}

export async function aFulfillmentOn(
  c: PoolClient,
  order_id: string,
  method_id: string
): Promise<string> {
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO fulfillments.fulfillments (id, order_id, method_id, status)
     VALUES (gen_random_uuid(), $1, $2, 'PENDING') RETURNING id`,
    [order_id, method_id]
  )
  return rows[0]!.id
}

export async function methodIdOf(
  c: PoolClient,
  type: string,
  direction: 'purchase' | 'sale'
): Promise<string> {
  const { rows } = await c.query<{ id: string }>(
    `SELECT id FROM fulfillments.methods WHERE type = $1 AND direction = $2::orders.direction`,
    [type, direction]
  )
  return rows[0]!.id
}
