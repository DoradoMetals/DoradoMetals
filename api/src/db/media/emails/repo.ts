import query from '#shared/db/query.ts'
import { sqlFrom } from '#shared/db/sql.ts'
import { ORDER_REFERENCE } from '#db/orders/repo.ts'
import type { Email } from '@dorado/contracts'
import type {
  DocumentSentMail,
  MailerAddressee,
  OrderReceivedMail,
  PayoutSentMail,
  ScheduleMail,
  ShipmentMail,
} from '@dorado/contracts'
import {
  DocumentSentMail as DocumentSent,
  MailerAddressee as Addressee,
  OrderReceivedMail as OrderReceived,
  PayoutSentMail as PayoutSent,
  ScheduleMail as Schedule,
  ShipmentMail as ShipmentContent,
} from '@dorado/contracts'
import type { Executor } from '#shared/db/executor.ts'
import type { PoolClient } from 'pg'

const sql = sqlFrom(import.meta.dirname)
const contentSql = (name: string): string =>
  sql(name).replace('/*__order_reference__*/', ORDER_REFERENCE)

export type NewEmail = {
  kind: Email['kind']
  status: Email['status']
  to_address: string
  subject: string | null
  order_id: string | null
  user_id?: string | null
  pdf_id?: string | null
  provider_message_id?: string | null
  error?: string | null
}

export async function hasSent(
  order_id: string,
  kinds: readonly Email['kind'][],
  executor?: Executor
): Promise<boolean> {
  const { rows } = await query<{ present: boolean }>(sql('has_sent'), [order_id, kinds], executor)
  return rows[0]?.present === true
}

export async function create(row: NewEmail, executor?: Executor): Promise<{ id: string }> {
  const { rows } = await query<{ id: string }>(
    sql('create'),
    [
      row.kind,
      row.status,
      row.to_address,
      row.subject,
      row.order_id,
      row.user_id,
      row.pdf_id,
      row.provider_message_id,
      row.error,
    ],
    executor
  )
  return rows[0]
}

export async function isSuppressed(to_address: string, executor?: Executor): Promise<boolean> {
  const { rows } = await query<{ present: boolean }>(sql('is_suppressed'), [to_address], executor)
  return rows[0]?.present === true
}

export async function getByProviderMessageId(
  provider_message_id: string,
  tx: PoolClient
): Promise<Email | undefined> {
  const { rows } = await query<Email>(sql('get_by_provider_message_id'), [provider_message_id], tx)
  return rows[0]
}

const DELIVERY_SQL = {
  delivered: 'apply_delivered',
  bounced: 'apply_bounced',
  complained: 'apply_complained',
} as const

export async function applyDelivery(
  id: string,
  outcome: keyof typeof DELIVERY_SQL,
  at: string,
  reason: string | null,
  tx: PoolClient
): Promise<boolean> {
  const params = outcome === 'bounced' ? [id, at, reason] : [id, at]
  const { rows } = await query<{ id: string }>(sql(DELIVERY_SQL[outcome]), params, tx)
  return rows.length > 0
}

async function contentOf(name: string, key: string, executor?: Executor): Promise<unknown> {
  const { rows } = await query<{ content: unknown }>(contentSql(name), [key], executor)
  return rows[0]?.content
}

export async function orderReceived(
  order_id: string,
  executor?: Executor
): Promise<OrderReceivedMail | null> {
  const row = await contentOf('content_order_received', order_id, executor)
  return row === undefined ? null : OrderReceived.parse(row)
}

export async function payoutSent(
  order_id: string,
  executor?: Executor
): Promise<PayoutSentMail | null> {
  const row = await contentOf('content_payout_sent', order_id, executor)
  return row === undefined ? null : PayoutSent.parse(row)
}

export async function shipmentSent(
  order_id: string,
  executor?: Executor
): Promise<ShipmentMail | null> {
  const row = await contentOf('content_shipment_sent', order_id, executor)
  return row === undefined ? null : ShipmentContent.parse(row)
}

export async function shipmentReceived(
  order_id: string,
  executor?: Executor
): Promise<ShipmentMail | null> {
  const row = await contentOf('content_shipment_received', order_id, executor)
  return row === undefined ? null : ShipmentContent.parse(row)
}

export async function pickupBooked(
  order_id: string,
  executor?: Executor
): Promise<ScheduleMail | null> {
  const row = await contentOf('content_pickup_booked', order_id, executor)
  return row === undefined ? null : Schedule.parse(row)
}

export async function pickupComplete(
  order_id: string,
  executor?: Executor
): Promise<ScheduleMail | null> {
  const row = await contentOf('content_pickup_complete', order_id, executor)
  return row === undefined ? null : Schedule.parse(row)
}

export async function appointmentBooked(
  order_id: string,
  executor?: Executor
): Promise<ScheduleMail | null> {
  const row = await contentOf('content_appointment_booked', order_id, executor)
  return row === undefined ? null : Schedule.parse(row)
}

export async function appointmentTomorrow(
  order_id: string,
  executor?: Executor
): Promise<ScheduleMail | null> {
  const row = await contentOf('content_appointment_tomorrow', order_id, executor)
  return row === undefined ? null : Schedule.parse(row)
}

export async function leadAddressee(
  lead_id: string,
  executor?: Executor
): Promise<MailerAddressee | null> {
  const { rows } = await query<{ content: unknown }>(sql('lead_addressee'), [lead_id], executor)
  return rows[0] ? Addressee.parse(rows[0].content) : null
}

export async function orderAddressee(
  order_id: string,
  executor?: Executor
): Promise<MailerAddressee | null> {
  const { rows } = await query<{ content: unknown }>(sql('order_addressee'), [order_id], executor)
  return rows[0] ? Addressee.parse(rows[0].content) : null
}

export async function documentSent(
  order_id: string,
  label: string,
  size_bytes: number,
  executor?: Executor
): Promise<DocumentSentMail | null> {
  const { rows } = await query<{ content: unknown }>(
    contentSql('content_document_sent'),
    [order_id, label, size_bytes],
    executor
  )
  const row = rows[0]?.content
  return row === undefined ? null : DocumentSent.parse(row)
}

export async function appointmentsDueTomorrow(executor?: Executor): Promise<string[]> {
  const { rows } = await query<{ order_id: string }>(sql('appointments_tomorrow'), [], executor)
  return rows.map((row) => row.order_id)
}
