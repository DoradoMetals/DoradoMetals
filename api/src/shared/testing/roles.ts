import type { PoolClient } from 'pg'
import { aUser, type BuiltUser } from '#shared/testing/builders/index.ts'
import type { User } from '@dorado/contracts'

// Roles-and-assignment test support (ruling 155/156). Fixtures only; every id
// comes from the database or the builders.

export const anEmployee = (c: PoolClient, options: Partial<User> = {}): Promise<BuiltUser> =>
  aUser(c, { ...options, role: 'employee' })

export const anOwner = (c: PoolClient, options: Partial<User> = {}): Promise<BuiltUser> =>
  aUser(c, { ...options, role: 'owner' })

export type AssignableTable = 'orders.orders' | 'refining.orders' | 'leads.leads' | 'auth.users'

const TABLES: readonly AssignableTable[] = [
  'orders.orders',
  'refining.orders',
  'leads.leads',
  'auth.users',
]

export async function assignTo(
  c: PoolClient,
  table: AssignableTable,
  id: string,
  assignee: string | null
): Promise<void> {
  if (!TABLES.includes(table)) throw new Error(`not an assignable table: ${table}`)
  await c.query(`UPDATE ${table} SET assigned_to_id = $2 WHERE id = $1`, [id, assignee])
}

export async function aRefinerOrder(
  c: PoolClient,
  assignee: string | null
): Promise<{ id: string }> {
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO refining.orders (refiner_id, direction, assigned_to_id)
     SELECT id, 'buy', $1 FROM refiners.refiners ORDER BY id LIMIT 1
     RETURNING id`,
    [assignee]
  )
  if (!rows[0]) throw new Error('refiners.refiners holds no counterparty')
  return rows[0]
}

export type RuleStrategy = 'round_robin' | 'least_open' | 'fixed'
export type RuleKind = 'lead' | 'order' | 'customer'

export async function anAssignmentRule(
  c: PoolClient,
  kind: RuleKind,
  strategy: RuleStrategy,
  members: string[],
  enabled = true
): Promise<{ id: string }> {
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO crm.assignment_rules (subject_kind, strategy, enabled)
     VALUES ($1, $2, $3) RETURNING id`,
    [kind, strategy, enabled]
  )
  const rule = rows[0]!
  for (const employee_user_id of members) {
    await c.query(
      `INSERT INTO crm.assignment_rule_members (rule_id, employee_user_id, weight)
       VALUES ($1, $2, 1)`,
      [rule.id, employee_user_id]
    )
  }
  return rule
}

// A list answers a bare array, a page of `items` (orders) or a page of `rows`
// (leads, LeadPage).
export const listOf = (body: unknown): { id: string }[] => {
  if (Array.isArray(body)) return body as { id: string }[]
  const page = body as { items?: unknown; rows?: unknown } | null
  const items = page?.items ?? page?.rows
  return Array.isArray(items) ? (items as { id: string }[]) : []
}
