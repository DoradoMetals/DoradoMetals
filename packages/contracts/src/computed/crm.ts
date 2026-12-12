import { z } from 'zod/v4'
import { Employee, EmployeeSummary } from '../auth/employees.js'
import { Call } from '../crm/calls.js'
import { CallState, SmsDeliveryStatus, SmsDirection } from '../crm/enums.js'
import { SmsMessage } from '../crm/sms_messages.js'
import { FunnelTarget } from '../crm/targets.js'
import { TimelineKind } from '../crm/timeline_kinds.js'
import { User } from '../auth/users.js'
import { Image } from '../media/images.js'

export const SmsMedia = z.object({
  url: z.string(),
  content_type: z.string(),
})
export type SmsMedia = z.infer<typeof SmsMedia>

export const SmsInbound = z.object({
  MessageSid: SmsMessage.shape.provider_sid,
  From: SmsMessage.shape.from_number,
  To: SmsMessage.shape.to_number,
  Body: SmsMessage.shape.body,
  NumMedia: z.coerce.number().int(),
  media: z.array(SmsMedia),
})
export type SmsInbound = z.infer<typeof SmsInbound>

export const SmsStatus = z.object({
  MessageSid: SmsMessage.shape.provider_sid,
  MessageStatus: SmsDeliveryStatus,
  ErrorCode: SmsMessage.shape.error_code.unwrap().optional(),
})
export type SmsStatus = z.infer<typeof SmsStatus>

export const CallStatus = z.object({
  CallSid: Call.shape.provider_sid,
  CallStatus: CallState,
  CallDuration: z.coerce.number().int(),
  RecordingUrl: Call.shape.recording_url.unwrap().optional(),
})
export type CallStatus = z.infer<typeof CallStatus>

export const CallToken = z.object({
  token: z.string(),
  identity: Employee.shape.id,
  expires_at: z.string(),
})
export type CallToken = z.infer<typeof CallToken>

export const CustomerTimelineKind = z.enum(['sms', 'call', 'email', 'order', 'note'])
export type CustomerTimelineKind = z.infer<typeof CustomerTimelineKind>

export const CallKind = z.enum(['Outgoing', 'No answer', 'Incoming', 'Missed'])
export type CallKind = z.infer<typeof CallKind>

export const CustomerTimeline = z
  .object({
    id: SmsMessage.shape.id,
    kind: CustomerTimelineKind,
    at: SmsMessage.shape.created_at,
    direction: SmsDirection,
    summary: z.string(),
    status: z.string(),
  })
  .extend({
    call_kind: CallKind.nullable(),
    duration_seconds: Call.shape.duration_seconds,
    recording_url: Call.shape.recording_url,
    actor_id: User.shape.id.nullable(),
    actor_name: User.shape.name,
  })
export type CustomerTimeline = z.infer<typeof CustomerTimeline>

export const SmsSendBody = z
  .object({
    user_id: SmsMessage.shape.user_id.unwrap().optional(),
    lead_id: z.string().uuid().optional(),
    body: SmsMessage.shape.body.unwrap(),
  })
  .extend({
    media: z.array(SmsMedia).optional(),
    image_ids: z.array(Image.shape.id).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.user_id) !== Boolean(v.lead_id), {
    message: 'exactly one of user_id or lead_id is required',
  })
export type SmsSendBody = z.infer<typeof SmsSendBody>

export const SmsConsentRequestBody = z
  .object({
    user_id: SmsMessage.shape.user_id.unwrap().optional(),
    lead_id: z.string().uuid().optional(),
  })
  .strict()
  .refine((v) => Boolean(v.user_id) !== Boolean(v.lead_id), {
    message: 'exactly one of user_id or lead_id is required',
  })
export type SmsConsentRequestBody = z.infer<typeof SmsConsentRequestBody>

export const LeadStage = z.enum(['New', 'Contacted', 'Responded', 'Converted'])
export type LeadStage = z.infer<typeof LeadStage>

export const InboxChannel = z.enum(['sms', 'call', 'voicemail'])
export type InboxChannel = z.infer<typeof InboxChannel>

export const InboxConversationKind = z.enum(['customer', 'lead', 'unknown'])
export type InboxConversationKind = z.infer<typeof InboxConversationKind>

export const ConversationKey = z.object({
  user_id: z.string().uuid().nullable(),
  phone: z.string().nullable(),
})
export type ConversationKey = z.infer<typeof ConversationKey>

export const InboxConversation = z.object({
  key: z.string(),
  kind: InboxConversationKind,
  name: z.string().nullable(),
  phone: z.string(),
  channel: InboxChannel,
  preview: z.string(),
  last_message_at: z.string(),
  unread_count: z.number().int(),
  assigned_to_id: z.string().uuid().nullable(),
})
export type InboxConversation = z.infer<typeof InboxConversation>

export const LeadTimeline = z.object({
  at: SmsMessage.shape.created_at,
  kind: TimelineKind.shape.key,
  label: TimelineKind.shape.label,
  actor_id: User.shape.id.nullable(),
  actor_name: User.shape.name.unwrap(),
  summary: z.string(),
  detail: z.string().nullable(),
})
export type LeadTimeline = z.infer<typeof LeadTimeline>

export const LeadResponseRates = z.object({
  text: z.number(),
  call: z.number(),
  email: z.number(),
})
export type LeadResponseRates = z.infer<typeof LeadResponseRates>

export const LeadFunnel = z
  .object({
    open: z.number().int(),
    unassigned: z.number().int(),
    never_contacted: z.number().int(),
    both: z.number().int(),
    conversion_rate: z.number(),
    median_hours_to_first_contact: z.number().nullable(),
  })
  .extend({
    response_rate_by_channel: LeadResponseRates,
    conversion_rate_target: FunnelTarget.shape.value.nullable(),
    hours_to_first_contact_target: FunnelTarget.shape.value.nullable(),
  })
export type LeadFunnel = z.infer<typeof LeadFunnel>

export const LeadSummaryWindow = z
  .object({
    created_from: z.iso.date().optional(),
    created_to: z.iso.date().optional(),
  })
  .strict()
export type LeadSummaryWindow = z.infer<typeof LeadSummaryWindow>

export const LeadConversionWeek = z.object({
  week_start: z.iso.date(),
  leads: z.number().int(),
  converted: z.number().int(),
  rate: z.number(),
})
export type LeadConversionWeek = z.infer<typeof LeadConversionWeek>

export const LeadSummary = z.object({
  totals: z.object({
    count: z.number().int(),
    unowned: z.number().int(),
    median_hours_to_first_contact: z.number().nullable(),
  }),
  response_rate_by_channel: LeadResponseRates,
  conversion: z.object({
    rate: z.number(),
    target: FunnelTarget.shape.value.nullable(),
    history: z.array(LeadConversionWeek),
  }),
  first_contact: z.object({
    median_hours: z.number().nullable(),
    target_hours: FunnelTarget.shape.value.nullable(),
  }),
  needs_attention: z.object({
    unassigned: z.number().int(),
    not_contacted: z.number().int(),
    both: z.number().int(),
    total: z.number().int(),
  }),
  counts_by_status: z.object({
    new: z.number().int(),
    contacted: z.number().int(),
    converted: z.number().int(),
    archived: z.number().int(),
    all: z.number().int(),
  }),
  response_rate: z.number(),
  deltas: z.object({
    response_rate_pts: z.number().nullable(),
    conversion_rate_pts: z.number().nullable(),
    median_first_contact_minutes: z.number().nullable(),
    needs_attention: z.number().int().nullable(),
  }),
})
export type LeadSummary = z.infer<typeof LeadSummary>

export const LeadAssignee = EmployeeSummary.extend({ open: z.number().int() })
export type LeadAssignee = z.infer<typeof LeadAssignee>

export const ActivitySubjectKind = z.enum(['customer', 'lead'])
export type ActivitySubjectKind = z.infer<typeof ActivitySubjectKind>

export const ActivityEntry = z.object({
  at: SmsMessage.shape.created_at,
  kind: TimelineKind.shape.key,
  label: TimelineKind.shape.label,
  actor_id: User.shape.id.nullable(),
  actor_name: User.shape.name.unwrap(),
  subject_kind: ActivitySubjectKind,
  subject_id: User.shape.id,
  subject_name: User.shape.name,
  summary: z.string(),
})
export type ActivityEntry = z.infer<typeof ActivityEntry>

export const ActivityFilter = z
  .object({})
  .extend({
    employee_id: User.shape.id.optional(),
    limit: z.coerce.number().int().positive().max(500).optional(),
    days: z.coerce.number().int().positive().max(365).optional(),
  })
  .strict()
export type ActivityFilter = z.infer<typeof ActivityFilter>
