import query from '#shared/db/query.ts'
import { buildUpdate } from '#shared/db/patch.ts'
import { expression, sqlFrom } from '#shared/db/sql.ts'
import { ARRIVED } from '#db/fulfillments/repo.ts'
import { LOT_POSITION } from '#db/inventory/lots/repo.ts'
import { LOT_FINE_OZ, LOT_VALUE, ORDER_VALUE } from '#db/pricing/repo.ts'
import type {
  AbandonedSale,
  Direction,
  Order,
  OrderFilter,
  OrderActivity,
  OrderActivityPage,
  OrderGuard,
  OrderListFacts,
  OrderListSummary,
  OrderRead,
  OrderSort,
  OrderViewFacts,
  OrderWrite,
  SearchHit,
  SettledAwaiting,
} from '@dorado/contracts'
import type { Executor } from '#shared/db/executor.ts'
import { columnsOf } from '#shared/db/columns.ts'
import {
  OrderActivity as Activity,
  OrderGuard as Guard,
  OrderListFacts as List,
  OrderListSummary as Summary,
  OrderSort as Sort,
  OrderViewFacts as Facts,
  OrderWrite as Write,
  SearchHit as Hit,
} from '@dorado/contracts'

const sql = sqlFrom(import.meta.dirname)
export const ORDER_REFERENCE = sql('order_reference').trim()
export const ORDER_STATE = expression(sql('order_state')).replaceAll(
  '/*__fulfillment_arrived__*/',
  ARRIVED
)
export const PAYMENT_FACTS = expression(sql('payment_facts'))
export const SOURCE_REFERENCE = expression(sql('source_reference'))
const ADOPT_FACTS = expression(sql('adopt_facts'))
const CASE_FACTS = expression(sql('case_facts'))
const COMPLETED_AT = expression(sql('completed_at'))
const PAYOUT_METHODS = expression(sql('payout_methods'))
const LIST_SQL = sql('list')
  .replaceAll('/*__order_reference__*/', ORDER_REFERENCE)
  .replaceAll('/*__order_state__*/', ORDER_STATE)
  .replaceAll('/*__lot_position__*/', LOT_POSITION)
  .replaceAll('/*__order_estimated_value__*/', ORDER_VALUE)
  .replaceAll('/*__lot_fine_oz__*/', LOT_FINE_OZ)
  .replaceAll('/*__lot_value__*/', LOT_VALUE)
  .replaceAll('/*__order_completed_at__*/', COMPLETED_AT.replace('/*__state__*/', 'p.state'))
  .replaceAll(
    '/*__order_action_facts__*/',
    expression(sql('action_facts'))
      .replace('/*__order_payment_facts__*/', PAYMENT_FACTS)
      .replace('/*__order_adopt_facts__*/', ADOPT_FACTS)
      .replace('/*__order_case_facts__*/', CASE_FACTS)
      .replace('/*__order_payout_methods__*/', PAYOUT_METHODS)
  )
const SUMMARY_SQL = sql('summary')
  .replaceAll('/*__order_state__*/', ORDER_STATE)
  .replaceAll('/*__lot_position__*/', LOT_POSITION)
const VIEW_SQL = sql('view')
  .replace('/*__order_reference__*/', ORDER_REFERENCE)
  .replace('/*__order_state__*/', ORDER_STATE)
  .replace('/*__order_payment_facts__*/', PAYMENT_FACTS)
  .replace('/*__lot_source_reference__*/', SOURCE_REFERENCE)
  .replace('/*__order_adopt_facts__*/', ADOPT_FACTS)
  .replace('/*__order_case_facts__*/', CASE_FACTS)
  .replace('/*__order_payout_methods__*/', PAYOUT_METHODS)
  .replace('/*__order_completed_at__*/', COMPLETED_AT.replace('/*__state__*/', ORDER_STATE))

export async function exists(id: string, executor?: Executor): Promise<boolean> {
  const { rows } = await query<{ present: boolean }>(sql('exists'), [id], executor)
  return rows[0]?.present === true
}

export async function directionOf(id: string, executor?: Executor): Promise<Direction | null> {
  const { rows } = await query<{ direction: Direction }>(sql('direction_of'), [id], executor)
  return rows[0]?.direction ?? null
}

export async function list(
  filter: OrderFilter,
  viewer_id: string | null,
  executor?: Executor
): Promise<OrderListFacts> {
  const { rows } = await query<{ view: unknown }>(
    LIST_SQL,
    [
      filter.direction ?? null,
      filter.user_id ?? null,
      filter.states ?? null,
      filter.assigned_to_id ?? null,
      filter.sort ?? null,
      filter.unassigned ?? null,
      filter.has_unassigned_lots ?? null,
      filter.limit ?? null,
      filter.offset ?? null,
      filter.q ?? null,
      viewer_id,
    ],
    executor
  )
  return List.parse(rows[0]?.view)
}

export async function summary(
  direction: Direction | null,
  viewer_id: string | null,
  executor?: Executor
): Promise<OrderListSummary> {
  const { rows } = await query<{ view: unknown }>(SUMMARY_SQL, [direction, viewer_id], executor)
  return Summary.parse(rows[0]?.view)
}

export async function sorts(executor?: Executor): Promise<OrderSort[]> {
  const { rows } = await query(sql('list_sorts'), [], executor)
  return rows.map((row) => Sort.parse(row))
}

export async function search(
  q: string,
  viewer_id: string | null,
  executor?: Executor
): Promise<SearchHit[]> {
  const { rows } = await query(sql('search'), [q, viewer_id], executor)
  return rows.map((row) => Hit.parse(row))
}

export async function getOne(id: string, executor?: Executor): Promise<OrderRead | undefined> {
  const { rows } = await query<OrderRead>(sql('get_one'), [id], executor)
  return rows[0]
}

export async function view(id: string, executor?: Executor): Promise<OrderViewFacts | undefined> {
  const { rows } = await query(VIEW_SQL, [id], executor)
  return rows[0] === undefined ? undefined : Facts.parse(rows[0])
}

export async function lock(id: string, executor: Executor): Promise<boolean> {
  const { rows } = await query(sql('lock'), [id], executor)
  return rows.length > 0
}

export async function ownerOf(id: string, executor?: Executor): Promise<string | null> {
  const { rows } = await query<{ user_id: string | null }>(sql('owner_of'), [id], executor)
  return rows[0]?.user_id ?? null
}

export const PATCHABLE = columnsOf(Write)
const GUARDABLE = columnsOf(Guard)

export async function update(
  id: string,
  patch: OrderWrite,
  guard: OrderGuard = {},
  executor?: Executor
): Promise<boolean> {
  const where: Record<string, unknown> = { id }
  for (const g of GUARDABLE) if (g in guard) where[g] = guard[g]
  const built = buildUpdate({
    table: 'orders.orders',
    allowed: PATCHABLE,
    patch,
    where,
    casts: { direction: 'orders.direction' },
    returning: 'id',
  })
  if (!built) return true
  const { rowCount } = await query(built.text, built.values, executor)
  return rowCount === 1
}

export async function findSalesAwaitingSettledIntent(
  executor?: Executor
): Promise<SettledAwaiting[]> {
  const { rows } = await query<SettledAwaiting>(
    sql('find_sales_awaiting_settled_intent'),
    [],
    executor
  )
  return rows
}

export async function findAbandonedSales(
  ttl_hours: number,
  executor?: Executor
): Promise<AbandonedSale[]> {
  const { rows } = await query<AbandonedSale>(sql('find_abandoned_sales'), [ttl_hours], executor)
  return rows
}

export async function createForCheckout(
  checkout_id: string,
  executor?: Executor
): Promise<Order | undefined> {
  const { rows } = await query<Order>(sql('create_from_checkout'), [checkout_id], executor)
  return rows[0]
}

export async function activity(
  order_id: string,
  page: OrderActivityPage,
  executor?: Executor
): Promise<OrderActivity[]> {
  const { rows } = await query(
    sql('activity'),
    [order_id, page.limit, page.before ?? null],
    executor
  )
  return rows.map((row) => Activity.parse(row))
}
