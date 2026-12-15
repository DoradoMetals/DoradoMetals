import * as assignments from '#crm/assignments/service.ts'
import * as refiningOrders from '#db/refining/orders/repo.ts'
import * as refiningLots from '#db/refining/lots/repo.ts'
import * as pool from '#db/inventory/pool/repo.ts'
import * as lots from '#db/inventory/lots/repo.ts'
import * as ordersRepo from '#db/orders/repo.ts'
import * as orderLots from '#db/orders/lots/repo.ts'
import * as refiners from '#db/refiners/repo.ts'
import * as pdfs from '#db/media/pdfs/repo.ts'
import * as refiningDocuments from '#db/refining/documents/repo.ts'

import * as rules from '#refining/rules.ts'
import * as fulfillmentService from '#logistics/fulfillments/service.ts'
import * as notesService from '#crm/notes/service.ts'
import withTransaction from '#shared/db/withTransaction.ts'
import { withDecisions } from '#shared/views.ts'
import type { Executor } from '#shared/db/executor.ts'
import type { PoolClient } from 'pg'
import { RefiningLotPatch, RefiningOrderPatch } from '@dorado/contracts'
import type {
  Lot,
  PoolBalance,
  PoolEntry,
  PoolEntryKind,
  PoolEntryView,
  PoolLockCreate,
  RefinerView,
  RefiningBatch,
  RefiningBatchResult,
  RefiningLot,
  RefiningLotPatchBody,
  RefiningOrder,
  RefiningOrderCreate,
  RefiningOrderDocument,
  RefiningOrderFilter,
  RefiningOrderList,
  RefiningOrderPatchBody,
  RefiningOrderRead,
  RefiningSettlement,
  RefiningSpot,
  SettlementLine,
} from '@dorado/contracts'

export async function list(
  filter: RefiningOrderFilter,
  viewer_id: string | null
): Promise<RefiningOrderList> {
  rules.assertKnownSort(filter.sort ?? null, await ordersRepo.sorts())
  const facts = await refiningOrders.list(filter, viewer_id)
  return withDecisions(facts, {
    items: facts.items.map((item) => withDecisions(item, { actions: rules.actionsFor(item) })),
  })
}

export async function view(id: string, executor?: Executor): Promise<RefiningOrderRead> {
  const found = await refiningOrders.view(id, executor)
  rules.assertRefiningOrder(found, id)
  return withDecisions(found, { actions: rules.actionsFor(found) })
}

// A refiner order is made already assigned: to the one its row names, else to
// the employee who made it, with its crm.assignments row (ruling 156).
async function createAssigned(
  row: RefiningOrderCreate,
  creator_id: string | null,
  tx: PoolClient
): Promise<RefiningOrder> {
  const created = await refiningOrders.create(row, tx)
  await assignments.assignRefiningOrder(created.id, row.assigned_to_id ?? null, creator_id, tx)
  return created
}

// creator_id is the employee making a refiner order, NULL for an owner. No
// rule assigns a refiner order, so one an employee makes is theirs unless the
// body names an assignee (decision D2); the same holds for the batch and the
// two sales below that open one.
export async function create(
  body: RefiningOrderCreate,
  creator_id: string | null = null
): Promise<RefiningOrderRead> {
  await assignments.assertAssignable(body.assigned_to_id, 'refining_order', null)
  const refiner = await refiners.viewOne(body.refiner_id)
  rules.assertRefiner(refiner, body.refiner_id)
  rules.assertBuyTakesNoLots(body.direction, body.lot_ids)
  const lot_ids = body.lot_ids ?? []
  if (lot_ids.length > 0) {
    rules.assertLotsExist(await lots.getByIds(lot_ids), lot_ids)
    rules.assertUnassigned(await refiningLots.alreadyBatched(lot_ids), lot_ids)
    rules.assertOnHandNamed(rules.notSendable(await lots.positionsOf(lot_ids)))
  }

  const fulfillment = body.fulfillment
  const created = await withTransaction(async (tx) => {
    if (body.direction === 'sell') {
      rules.assertNoOpenSellOrder(await refiningOrders.findOpenSell(body.refiner_id, tx))
    }
    const row = await createAssigned(body, creator_id, tx)
    if (lot_ids.length > 0) await refiningLots.assign(row.id, lot_ids, tx)
    if (fulfillment) {
      const made = await fulfillmentService.createForRefiningOrder(
        row.id,
        fulfillment.method_id,
        tx
      )
      await fulfillmentService.patchChoices(made.fulfillment.id, fulfillment.choices, tx)
    }
    if (body.notes) await notesService.createIn({ body: body.notes, refining_order_id: row.id }, tx)
    return row
  })
  return await view(created.id)
}

export async function batch(
  body: RefiningBatch,
  creator_id: string | null = null
): Promise<RefiningBatchResult> {
  rules.assertBatchGrain(body)
  const refiner = await refiners.viewOne(body.refiner_id)
  rules.assertRefiner(refiner, body.refiner_id)

  const explicit = body.lot_ids !== undefined
  const rawNamed = explicit
    ? body.lot_ids!
    : (await Promise.all(body.order_ids!.map((order_id) => orderLots.getFor(order_id))))
        .flat()
        .map((row) => row.lot_id)
  const named = [...new Set(rawNamed)]

  if (explicit) rules.assertLotsExist(await lots.getByIds(named), named)

  const takenIds = new Set(await refiningLots.alreadyBatched(named))
  if (explicit) rules.assertUnassigned([...takenIds], named)

  const positions = await lots.positionsOf(named)
  const eligible = positions.filter((row) => row.position === 'on hand' && !takenIds.has(row.id))
  const skipped = positions.filter((row) => row.position !== 'on hand' || takenIds.has(row.id))

  if (explicit) {
    rules.assertOnHandNamed(skipped.filter((row) => !takenIds.has(row.id)))
  }

  const target = await withTransaction(async (tx) => {
    const open = await refiningOrders.findOpenSell(body.refiner_id, tx)
    rules.assertOpenSellIsTheirs(open, creator_id)
    const order =
      open ??
      (await createAssigned(
        { refiner_id: body.refiner_id, direction: 'sell', location_id: body.location_id },
        creator_id,
        tx
      ))
    if (eligible.length > 0) {
      await refiningLots.assign(
        order.id,
        eligible.map((row) => row.id),
        tx
      )
    }
    return order
  })

  return rules.batchResult(await view(target.id), eligible.length, skipped)
}

export async function cancel(id: string): Promise<RefiningOrderRead> {
  const order = await refiningOrders.getOne(id)
  rules.assertRefiningOrder(order, id)
  rules.assertCancellable(order)
  const held = await refiningLots.getFor(id)
  rules.assertNoLotSettled(order, await lots.getByIds(held.map((link) => link.lot_id)))
  await withTransaction(async (tx) => {
    await refiningLots.releaseFor(id, tx)
    rules.assertRefiningOrder(await refiningOrders.cancel(id, tx), id)
  })
  return await view(id)
}

export async function markReturned(id: string): Promise<RefiningOrderRead> {
  const order = await refiningOrders.getOne(id)
  rules.assertRefiningOrder(order, id)
  rules.assertReturnable(order, await refiningOrders.goodsMoved(id))
  await withTransaction(async (tx) => {
    rules.assertReturnedSome(order, await refiningLots.markReturned(id, tx))
  })
  return await view(id)
}

export async function spotsFor(id: string): Promise<RefiningSpot[]> {
  rules.assertRefiningOrder(await refiningOrders.getOne(id), id)
  return await refiningOrders.spots(id)
}

export async function documentsFor(id: string): Promise<RefiningOrderDocument[]> {
  const order = await refiningOrders.getOne(id)
  rules.assertRefiningOrder(order, id)
  const stored = await pdfs.storedKinds(null, id)
  const offered = await refiningDocuments.list(order.direction)
  return rules.documentsFor(order.sent_at !== null, stored, offered)
}

export async function settlementLinesFor(id: string): Promise<SettlementLine[]> {
  rules.assertRefiningOrder(await refiningOrders.getOne(id), id)
  return await refiningLots.settlementLines(id)
}

export async function patch(id: string, body: RefiningOrderPatchBody): Promise<RefiningOrderRead> {
  const changes = RefiningOrderPatch.strip().parse(body)
  rules.assertNamesAField(changes)
  const order = await refiningOrders.getOne(id)
  rules.assertRefiningOrder(order, id)
  rules.assertFresh(order.updated_at, body.expected_updated_at, `refiner order ${order.number}`)
  rules.assertPatchable(order, changes)
  const written = await withTransaction(async (tx) => {
    await assignments.recordMove('refining_order', id, order.assigned_to_id, changes, tx)
    return await refiningOrders.update(id, changes, tx)
  })
  rules.assertRefiningOrder(written, id)
  return await view(id)
}

export async function lotsFor(refining_order_id: string): Promise<RefiningLot[]> {
  return await refiningLots.getFor(refining_order_id)
}

export async function assignLots(
  refining_order_id: string,
  lot_ids: string[]
): Promise<RefiningLot[]> {
  const order = await refiningOrders.getOne(refining_order_id)
  rules.assertRefiningOrder(order, refining_order_id)
  rules.assertTakesLots(order)
  rules.assertLotsExist(await lots.getByIds(lot_ids), lot_ids)
  rules.assertUnassigned(await refiningLots.alreadyBatched(lot_ids), lot_ids)
  rules.assertOnHandNamed(
    (await lots.positionsOf(lot_ids)).filter((row) => row.position !== 'on hand')
  )

  return await withTransaction((tx) => refiningLots.assign(refining_order_id, lot_ids, tx))
}

export async function removeLot(id: string): Promise<void> {
  const lot = await refiningLots.getOne(id)
  rules.assertRefiningLot(lot, id)
  const order = await refiningOrders.getOne(lot.refining_order_id)
  rules.assertRefiningOrder(order, lot.refining_order_id)
  const current = await lots.getOne(lot.lot_id)
  rules.assertRefiningLot(current, lot.lot_id)
  rules.assertLotRemovable(order, lot, current)
  await withTransaction(async (tx) =>
    rules.assertLotRemoved(await refiningLots.release(id, tx), id)
  )
}

export async function recordAssay(id: string, body: RefiningLotPatchBody): Promise<Lot> {
  const changes = RefiningLotPatch.strip().parse(body)
  rules.assertNamesAField(changes)
  const link = await refiningLots.getOne(id)
  rules.assertRefiningLot(link, id)
  const current = await lots.getOne(link.lot_id)
  rules.assertRefiningLot(current, link.lot_id)
  rules.assertFresh(current.updated_at, body.expected_updated_at, `refiner lot ${id}`)
  rules.assertWeighable(changes, current)

  const written = await withTransaction((tx) => refiningLots.update(id, changes, tx))
  rules.assertRefiningLot(written, id)
  return written
}

export async function send(id: string): Promise<RefiningOrderRead> {
  const order = await refiningOrders.getOne(id)
  rules.assertRefiningOrder(order, id)
  rules.assertSendable(order, await refiningLots.getFor(id))

  await withTransaction((tx) => refiningOrders.send(id, tx))
  return await view(id)
}

export async function settle(id: string, body: RefiningSettlement): Promise<RefiningOrderRead> {
  const order = await refiningOrders.getOne(id)
  rules.assertRefiningOrder(order, id)
  rules.assertSettleable(order)
  rules.assertPooledHasNoSpot(order, body.lots)

  const held = await refiningLots.getFor(id)
  rules.assertSettling(held, body.lots)

  const current = await lots.getByIds(held.map((lot) => lot.lot_id))
  rules.assertUnsettled(current, body.lots)
  for (const line of body.lots) {
    rules.assertWeighable(
      line,
      current.find((lot) => lot.id === line.lot_id)!
    )
  }

  await withTransaction(async (tx) => {
    const settled = await refiningLots.settle(id, body.lots, tx)
    rules.assertEveryLotSettled(settled.length, body.lots.length, id)
    rules.assertRefiningOrder(
      await refiningOrders.settle(id, body.fee ?? null, body.statement_reference ?? null, tx),
      id
    )
    await pool.credit(
      id,
      settled.map((link) => link.lot_id),
      tx
    )
  })

  return await view(id)
}

export async function balances(
  refiner_id: string | null,
  metal_id: string | null
): Promise<PoolBalance[]> {
  return await pool.balances(refiner_id, metal_id)
}

export async function entries(
  refiner_id: string | null,
  metal_id: string | null,
  entry: PoolEntryKind | null
): Promise<PoolEntryView[]> {
  return await pool.entries(refiner_id, metal_id, entry)
}

export async function lockFromPool(body: PoolLockCreate): Promise<PoolEntry> {
  if (body.refining_order_id) {
    rules.assertRefiningOrder(
      await refiningOrders.getOne(body.refining_order_id),
      body.refining_order_id
    )
  }
  rules.assertLockable(body.troy_oz)
  return await withTransaction((tx) => pool.lock(body, tx))
}

export async function supplyOrder(
  order_id: string,
  refiner_id: string,
  creator_id: string | null = null
): Promise<RefiningOrderRead> {
  rules.assertSaleOrder(await ordersRepo.directionOf(order_id), order_id)
  const refiner = await refiners.viewOne(refiner_id)
  rules.assertRefiner(refiner, refiner_id)

  const lot_ids = (await orderLots.getFor(order_id)).map((row) => row.lot_id)
  rules.assertSuppliable(lot_ids, order_id)
  rules.assertUnassigned(await refiningLots.alreadyBatched(lot_ids), lot_ids)

  const id = await withTransaction(async (tx) => {
    const created = await createAssigned({ refiner_id, direction: 'buy' }, creator_id, tx)
    await refiningLots.assign(created.id, lot_ids, tx)
    return created.id
  })

  return await send(id)
}

export async function sellToRefiner(
  order_id: string,
  refiner_id: string,
  creator_id: string | null = null
): Promise<RefiningOrderRead> {
  rules.assertPurchaseOrder(await ordersRepo.directionOf(order_id), order_id)
  rules.assertOrderExists(await ordersRepo.getOne(order_id), order_id)
  const refiner = await refiners.viewOne(refiner_id)
  rules.assertRefiner(refiner, refiner_id)

  const lot_ids = (await orderLots.getFor(order_id)).map((row) => row.lot_id)
  rules.assertSuppliable(lot_ids, order_id)
  rules.assertUnassigned(await refiningLots.alreadyBatched(lot_ids), lot_ids)

  const id = await withTransaction(async (tx) => {
    const open = await refiningOrders.findOpenSell(refiner_id, tx)
    rules.assertOpenSellIsTheirs(open, creator_id)
    const target = open ?? (await createAssigned({ refiner_id, direction: 'sell' }, creator_id, tx))
    await refiningLots.assign(target.id, lot_ids, tx)
    return target.id
  })
  return await view(id)
}

export async function allRefiners(): Promise<RefinerView[]> {
  return await refiners.viewAll()
}

export async function refinerFromId(id: string): Promise<RefinerView | null> {
  return (await refiners.viewOne(id)) ?? null
}
