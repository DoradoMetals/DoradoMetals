import withTransaction from '#shared/db/withTransaction.ts'
import { attempt } from '#shared/attempt.ts'
import * as leads from '#db/leads/repo.ts'
import * as notes from '#db/crm/notes/repo.ts'
import * as consentEvents from '#db/crm/consent-events/repo.ts'
import * as smsRepo from '#db/crm/sms-messages/repo.ts'
import * as callsRepo from '#db/crm/calls/repo.ts'
import * as assignmentsService from '#crm/assignments/service.ts'
import * as usersService from '#accounts/users/service.ts'
import * as smsService from '#crm/sms/service.ts'
import * as estimateItems from '#db/leads/estimate-items/repo.ts'
import * as checkoutService from '#checkout/service.ts'
import * as pricing from '#pricing/index.ts'
import * as rules from '#crm/leads/rules.ts'
import type {
  AdminUser,
  LeadAssignBody,
  LeadConvertBody,
  LeadFilter,
  LeadPage,
  LeadPatch,
  LeadView,
} from '@dorado/contracts'

export async function getOne(id: string): Promise<LeadView> {
  const row = await leads.getOne(id)
  rules.assertLead(row, id)
  return row
}

// viewer_id scopes an employee to the leads assigned to them (ruling 155);
// NULL for an owner.
export async function list(filter: LeadFilter, viewer_id: string | null): Promise<LeadPage> {
  if (filter.sort !== 'estimated_value') return await leads.list(filter, viewer_id, null)
  const ranked = await pricing.leadEstimateRank(
    await leads.matchingIds(filter, viewer_id),
    filter.direction
  )
  return await leads.list(filter, viewer_id, ranked)
}

export async function exportCsv(filter: LeadFilter, viewer_id: string | null): Promise<string> {
  return await leads.exportCsv(filter, viewer_id)
}

export async function assign(body: LeadAssignBody): Promise<LeadView[]> {
  return withTransaction(async (client) => {
    await assignmentsService.assertAssignable(body.assigned_to_id, 'lead', null, client)
    const written: LeadView[] = []
    for (const id of body.lead_ids) {
      const before = await leads.getOne(id, client)
      rules.assertLead(before, id)
      const row = await leads.update(id, { assigned_to_id: body.assigned_to_id }, client)
      rules.assertLead(row, id)
      if (rules.assignmentMoved(before, { assigned_to_id: body.assigned_to_id })) {
        await assignmentsService.record(
          { user_id: null, lead_id: id, assigned_to_id: body.assigned_to_id },
          client
        )
      }
      written.push(row)
    }
    return written
  })
}

// creator_id is the employee making a lead, NULL for an owner: a lead no parent
// and no enabled rule assigns is theirs, so it is never out of their reach
// (decision item 126).
export async function create(lead: LeadPatch, creator_id: string | null = null): Promise<LeadView> {
  return withTransaction(async (client) => {
    await assignmentsService.assertAssignable(lead.assigned_to_id, 'lead', null, client)
    if (lead.phone) {
      await leads.lockPhone(lead.phone, client)
      rules.assertPhoneFree(await leads.byPhone(lead.phone, client))
    }
    const row = await leads.create(lead, client)
    if (row.assigned_to_id) {
      await assignmentsService.record(
        { user_id: null, lead_id: row.id, assigned_to_id: row.assigned_to_id },
        client
      )
      return row
    }
    if (!(await assignmentsService.autoAssign('lead', row.id, client, null, creator_id))) return row
    const assigned = await leads.getOne(row.id, client)
    rules.assertLead(assigned, row.id)
    return assigned
  })
}

export async function update(id: string, patch: LeadPatch): Promise<LeadView> {
  return withTransaction(async (client) => {
    const before = await leads.getOne(id, client)
    rules.assertLead(before, id)
    const moved = rules.assignmentMoved(before, patch)
    if (moved) await assignmentsService.assertAssignable(patch.assigned_to_id, 'lead', id, client)
    const row = await leads.update(id, patch, client)
    rules.assertLead(row, id)

    if (moved) {
      await assignmentsService.record(
        { user_id: null, lead_id: id, assigned_to_id: patch.assigned_to_id ?? null },
        client
      )
    }

    if (patch.sms_consent_method === undefined) return row
    const stamped =
      patch.sms_consent_method === null
        ? await leads.clearSmsConsent(id, client)
        : await leads.recordSmsConsent(
            id,
            patch.sms_consent_method,
            new Date().toISOString(),
            client
          )
    rules.assertLead(stamped, id)
    await consentEvents.create(
      {
        user_id: null,
        lead_id: id,
        kind: patch.sms_consent_method === null ? 'opt_out' : 'opt_in',
        method: patch.sms_consent_method,
      },
      client
    )
    return stamped
  })
}

export async function remove(id: string): Promise<void> {
  const archived = await withTransaction((client) => leads.remove(id, client))
  rules.assertArchivedNow(archived, id)
}

export async function restore(id: string): Promise<LeadView> {
  return withTransaction(async (client) => {
    rules.assertLead(await leads.getOne(id, client), id)
    const row = await leads.restore(id, client)
    rules.assertArchived(row, id)
    return row
  })
}

export async function convert(id: string, body: LeadConvertBody): Promise<AdminUser> {
  const { user, welcome } = await withTransaction(async (tx) => {
    const lead = await leads.getOne(id, tx)
    rules.assertLead(lead, id)
    rules.assertNotArchived(lead)
    rules.assertNotConverted(lead)

    const name = body.name ?? lead.name
    const phone_number = body.phone ?? lead.phone
    const email = body.email ?? lead.email
    rules.assertHasEmail(lead, email)

    const created = await usersService.createFromLead(
      {
        name,
        phone_number,
        email,
        sms_consent_at: lead.sms_consent_at,
        sms_consent_method: lead.sms_consent_method,
      },
      tx
    )
    // Ruling 156: the customer keeps the lead's assignee; only a lead with
    // none sends the customer through the customer rule.
    await assignmentsService.autoAssign('customer', created.id, tx, lead.assigned_to_id)
    const user = await usersService.getUser(created.id, tx)
    rules.assertConvertedUser(user, created.id)

    if (phone_number) {
      await smsRepo.attachToUser(phone_number, user.id, tx)
      await callsRepo.attachToUser(phone_number, user.id, tx)
    }
    await notes.repointLeadToUser(id, user.id, tx)

    if (body.carry_estimate !== false) {
      const lines = await estimateItems.carryLines(id, tx)
      if (lines.length) await checkoutService.replaceLots(user.id, 'purchase', lines, tx)
    }

    const converted = await leads.markConverted(id, tx)
    rules.assertLead(converted, id)
    return { user, welcome: Boolean(lead.sms_consent_at && user.phone_number) }
  })

  if (welcome) {
    await attempt('leads.smsConsentWelcome', () =>
      smsService.sendConsentWelcome(user.phone_number!)
    )
  }
  return user
}
