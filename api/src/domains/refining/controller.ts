import { isOwner } from '#shared/middleware/authMiddleware.ts'
import * as assignments from '#crm/assignments/service.ts'
import { callerId, viewerScope } from '#shared/http/caller.ts'
import { asyncHandler } from '#shared/middleware/asyncHandler.ts'
import { refuseWith } from '#shared/http/refuse.ts'
import { strictBody, uuidLike, uuidParam } from '#shared/http/validate.ts'
import * as refining from '#refining/service.ts'
import {
  OrderState,
  PoolEntryKind,
  PoolLockCreate,
  RefiningBatch,
  RefiningDirection,
  RefiningLotPatchBody,
  RefiningLotsBody,
  RefiningOrderCreate,
  RefiningOrderPatchBody,
  RefiningSettlement,
  RefiningSupply,
} from '@dorado/contracts'
import type { Request } from 'express'

const named = (req: Request, key: string): string | null =>
  typeof req.query[key] === 'string' ? (req.query[key] as string) : null

const countIn = (req: Request, key: string): number | null => {
  const raw = named(req, key)
  if (raw === null) return null
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 0) refuseWith(400, `"${key}" is a whole number`)
  return value
}

const idIn = (req: Request, key: string): string | null => {
  const raw = named(req, key)
  if (raw !== null && !uuidLike.safeParse(raw).success) refuseWith(400, `"${key}" must be a uuid`)
  return raw
}

export const listRefiningOrders = asyncHandler(async (req, res) => {
  const direction = named(req, 'direction')
  if (direction !== null && !RefiningDirection.safeParse(direction).success) {
    refuseWith(400, `"direction" is ${RefiningDirection.options.join(' or ')}`)
  }
  const state = named(req, 'state')
  if (state !== null && !OrderState.safeParse(state).success) {
    refuseWith(400, `"state" is one of ${OrderState.options.join(', ')}`)
  }
  const limit = countIn(req, 'limit')
  if (limit === 0) refuseWith(400, '"limit" is at least 1')
  return res.json(
    await refining.list(
      {
        refiner_id: idIn(req, 'refiner_id') ?? undefined,
        direction: direction as never,
        state: state as never,
        assigned_to_id: idIn(req, 'assigned_to_id'),
        sort: named(req, 'sort'),
        limit,
        offset: countIn(req, 'offset'),
      },
      viewerScope(req)
    )
  )
})

export const getRefiningOrder = asyncHandler(async (req, res) => {
  return res.json(await refining.view(uuidParam(req, 'id')))
})

export const createRefiningOrder = asyncHandler(async (req, res) => {
  const body = strictBody(RefiningOrderCreate, req.body)
  assignments.assertAssignsOnCreate(isOwner(req), callerId(req), body)
  return res.status(201).json(await refining.create(body, viewerScope(req)))
})

export const batchRefiningOrders = asyncHandler(async (req, res) => {
  return res
    .status(201)
    .json(await refining.batch(strictBody(RefiningBatch, req.body), viewerScope(req)))
})

export const patchRefiningOrder = asyncHandler(async (req, res) => {
  const body = strictBody(RefiningOrderPatchBody, req.body)
  assignments.assertOwnerAssigns(isOwner(req), body)
  return res.json(await refining.patch(uuidParam(req, 'id'), body))
})

export const sendRefiningOrder = asyncHandler(async (req, res) => {
  return res.json(await refining.send(uuidParam(req, 'id')))
})

export const settleRefiningOrder = asyncHandler(async (req, res) => {
  const body = strictBody(RefiningSettlement, req.body)
  return res.json(await refining.settle(uuidParam(req, 'id'), body))
})

export const cancelRefiningOrder = asyncHandler(async (req, res) => {
  return res.json(await refining.cancel(uuidParam(req, 'id')))
})

export const markRefiningOrderReturned = asyncHandler(async (req, res) => {
  return res.json(await refining.markReturned(uuidParam(req, 'id')))
})

export const getRefiningSpots = asyncHandler(async (req, res) => {
  return res.json(await refining.spotsFor(uuidParam(req, 'id')))
})

export const getRefiningDocuments = asyncHandler(async (req, res) => {
  return res.json(await refining.documentsFor(uuidParam(req, 'id')))
})

export const getRefiningSettlementLines = asyncHandler(async (req, res) => {
  return res.json(await refining.settlementLinesFor(uuidParam(req, 'id')))
})

export const sellToRefiner = asyncHandler(async (req, res) => {
  const { refiner_id } = strictBody(RefiningSupply, req.body)
  return res
    .status(201)
    .json(await refining.sellToRefiner(uuidParam(req, 'id'), refiner_id, viewerScope(req)))
})

export const getRefiningLots = asyncHandler(async (req, res) => {
  return res.json(await refining.lotsFor(uuidParam(req, 'id')))
})

export const assignRefiningLots = asyncHandler(async (req, res) => {
  const { lot_ids } = strictBody(RefiningLotsBody, req.body)
  return res.status(201).json(await refining.assignLots(uuidParam(req, 'id'), lot_ids))
})

export const patchRefiningLot = asyncHandler(async (req, res) => {
  const body = strictBody(RefiningLotPatchBody, req.body)
  return res.json(await refining.recordAssay(uuidParam(req, 'id'), body))
})

export const deleteRefiningLot = asyncHandler(async (req, res) => {
  await refining.removeLot(uuidParam(req, 'id'))
  return res.status(204).end()
})

export const getPoolBalances = asyncHandler(async (req, res) => {
  return res.json(await refining.balances(named(req, 'refiner_id'), named(req, 'metal_id')))
})

export const getPoolEntries = asyncHandler(async (req, res) => {
  const entry = named(req, 'entry')
  if (entry !== null && !PoolEntryKind.safeParse(entry).success) {
    refuseWith(400, `"entry" is ${PoolEntryKind.options.join(' or ')}`)
  }
  return res.json(
    await refining.entries(named(req, 'refiner_id'), named(req, 'metal_id'), entry as never)
  )
})

export const createPoolLock = asyncHandler(async (req, res) => {
  return res.status(201).json(await refining.lockFromPool(strictBody(PoolLockCreate, req.body)))
})

export const getAllRefiners = asyncHandler(async (_req, res) => {
  return res.json(await refining.allRefiners())
})

export const supplyOrder = asyncHandler(async (req, res) => {
  const { refiner_id } = strictBody(RefiningSupply, req.body)
  return res
    .status(201)
    .json(await refining.supplyOrder(uuidParam(req, 'id'), refiner_id, viewerScope(req)))
})
