import * as funnel from '#db/leads/funnel/repo.ts'
import type { LeadAssignee, LeadFunnel, LeadSummary, LeadSummaryWindow } from '@dorado/contracts'

export async function get(): Promise<LeadFunnel> {
  return await funnel.get()
}

// viewer_id scopes an employee to the leads assigned to them (ruling 155);
// NULL for an owner.
export async function summary(
  window: LeadSummaryWindow,
  viewer_id: string | null
): Promise<LeadSummary> {
  return await funnel.summary(window, viewer_id)
}

export async function assignees(): Promise<LeadAssignee[]> {
  return await funnel.assignees()
}
