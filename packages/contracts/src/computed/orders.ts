import { z } from 'zod/v4'
import { Uuid } from '../uuid.js'
import { UserSummary } from '../auth/users.js'
import { Pdf } from '../media/pdfs.js'
import { RefiningDocument } from '../refining/documents.js'
import { EmailKind, EmailStatus } from '../media/enums.js'
import { SpotLockEvent } from '../orders/spot_locks.js'
import { Rail, TransferKind, TransferState } from '../payments/enums.js'

export const OrderState = z.enum([
  'Cancelled',
  'Draft',
  'Awaiting Receipt',
  'At Refiner',
  'Awaiting Finalize',
  'Ready to Pay',
  'Awaiting Payment',
  'Preparing',
  'In Transit',
  'Awaiting Delivery',
  'Pending Assay',
  'Settled',
  'Disputed',
  'Completed',
])
export type OrderState = z.infer<typeof OrderState>

export const SearchKind = z.enum(['order', 'refining_order', 'customer', 'lead', 'lot'])
export type SearchKind = z.infer<typeof SearchKind>

export const SearchHit = z.object({
  kind: SearchKind,
  id: Uuid,
  reference: z.string(),
  title: z.string(),
})
export type SearchHit = z.infer<typeof SearchHit>

export const Action = z.object({
  name: z.string(),
  confirm: z.string().nullable(),
  override: z.string().nullable(),
})
export type Action = z.infer<typeof Action>

export const OrderPaymentFacts = z.object({
  received: z.number(),
  refunded: z.number(),
  refundable: z.number(),
  credit: z.number(),
  charge_received: z.boolean(),
})
export type OrderPaymentFacts = z.infer<typeof OrderPaymentFacts>

export const OrderAdoptFacts = z.object({
  assayed_lots: z.number().int(),
  combining_lots: z.number().int(),
})
export type OrderAdoptFacts = z.infer<typeof OrderAdoptFacts>

export const OrderCaseFacts = z.object({
  claims: z.number().int(),
  open_claims: z.number().int(),
  open_disputes: z.number().int(),
})
export type OrderCaseFacts = z.infer<typeof OrderCaseFacts>

export const OverrideBody = z.object({ override_reason: z.string().nullable() }).partial().strict()
export type OverrideBody = z.infer<typeof OverrideBody>

export const OrderActions = z.array(Action)
export type OrderActions = z.infer<typeof OrderActions>

export const SettledAwaiting = z.object({
  order_id: Uuid,
  payment_intent_id: z.string(),
})
export type SettledAwaiting = z.infer<typeof SettledAwaiting>

export const AbandonedSale = z.object({
  order_id: Uuid,
  user_id: Uuid.nullable(),
  used_funds: z.boolean().nullable(),
  reserved_funds: z.number().nullable(),
  payment_intent_id: z.string().nullable(),
  payment_status: z.string().nullable(),
})
export type AbandonedSale = z.infer<typeof AbandonedSale>

export const OrderDocumentName = z.enum([
  'Invoice',
  'Sales Invoice',
  'Shipment Manifest',
  'Return Shipment Manifest',
  'Shipping Instructions',
  'Pickup Manifest',
  'Pickup Instructions',
  'Intake Receipt',
  'Appointment Instructions',
  'Quote Estimate',
])
export type OrderDocumentName = z.infer<typeof OrderDocumentName>

export const OrderDocument = z
  .object({
    kind: Pdf.shape.kind,
    name: OrderDocumentName,
    available: z.boolean(),
  })
  .extend({
    pdf_id: Pdf.shape.id.nullable(),
    size_bytes: Pdf.shape.size_bytes,
    created_at: Pdf.shape.created_at.nullable(),
    created_by_id: Pdf.shape.created_by_id,
    imported: Pdf.shape.imported,
    shared_at: Pdf.shape.shared_at,
    shared_by_id: Pdf.shape.shared_by_id,
  })
  .strict()
export type OrderDocument = z.infer<typeof OrderDocument>

export const CustomerOrderDocument = OrderDocument.omit({
  created_by_id: true,
  shared_at: true,
  shared_by_id: true,
})
export type CustomerOrderDocument = z.infer<typeof CustomerOrderDocument>

export const RefiningOrderDocument = OrderDocument.omit({
  name: true,
  imported: true,
  shared_at: true,
  shared_by_id: true,
}).extend({ name: RefiningDocument.shape.name })
export type RefiningOrderDocument = z.infer<typeof RefiningOrderDocument>

export const StoredDocument = Pdf.pick({
  id: true,
  kind: true,
  size_bytes: true,
  created_at: true,
  created_by_id: true,
})
export type StoredDocument = z.infer<typeof StoredDocument>

export const ImportedDocument = Pdf.pick({
  kind: true,
  size_bytes: true,
  created_at: true,
  created_by_id: true,
  imported: true,
  shared_at: true,
  shared_by_id: true,
}).extend({ pdf_id: Pdf.shape.id, available: OrderDocument.shape.available })
export type ImportedDocument = z.infer<typeof ImportedDocument>

export const OrderViewUser = UserSummary.extend({ orders_to_date: z.number().int() })
export type OrderViewUser = z.infer<typeof OrderViewUser>

export const OrderActivityKind = z.enum([
  'order_created',
  'order_updated',
  'order_cancelled',
  'spots_locked',
  'spots_unlocked',
  'transfer_created',
  'transfer_sent',
  'transfer_completed',
  'transfer_event',
  'document_stored',
  'email_sent',
  'refiner_sent',
  'refiner_settled',
  'arrived',
])
export type OrderActivityKind = z.infer<typeof OrderActivityKind>

export const OrderActivityDetail = z
  .object({
    metal_id: SpotLockEvent.shape.metal_id,
    transfer_kind: TransferKind,
    rail: Rail,
    state: TransferState,
    override_reason: z.string(),
    event_type: z.string(),
    document_kind: Pdf.shape.kind,
    email_kind: EmailKind,
    email_status: EmailStatus,
  })
  .partial()
export type OrderActivityDetail = z.infer<typeof OrderActivityDetail>

export const OrderActivity = z.object({
  at: z.string(),
  kind: OrderActivityKind,
  actor_id: Uuid.nullable(),
  subject_id: Uuid,
  detail: OrderActivityDetail.nullable(),
})
export type OrderActivity = z.infer<typeof OrderActivity>

export const OrderActivityPage = z
  .object({
    limit: z.coerce.number().int().min(1).max(500).default(100),
    before: z.iso.datetime({ offset: true }).optional(),
  })
  .strict()
export type OrderActivityPage = z.infer<typeof OrderActivityPage>
