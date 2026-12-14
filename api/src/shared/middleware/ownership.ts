import { isOwner } from '#shared/middleware/authMiddleware.ts'
import * as assignments from '#crm/assignments/service.ts'
import type { NextFunction, Request, Response } from 'express'
import type { PoolClient } from 'pg'
import query from '#shared/db/query.ts'
import { uuidValue } from '#shared/http/validate.ts'

// The id a request names, as the lower-case uuid every lookup compares; any
// other value is a 400 here, never skipped. Absent (not there, null or empty)
// names nothing.
function namedId(raw: unknown, name: string): string | null {
  const first = Array.isArray(raw) ? raw[0] : raw
  if (first === undefined || first === null || first === '') return null
  return uuidValue(first, name)
}

function orderIdFrom(body: { order_id?: unknown } = {}): string | null {
  return namedId(body.order_id, 'order_id')
}

export async function orderOwnedBy(
  orderId: string,
  userId: string,
  executor?: PoolClient
): Promise<boolean> {
  const { rows } = await query(
    `SELECT 1 FROM orders.orders WHERE id = $1 AND user_id = $2 LIMIT 1`,
    [orderId, userId],
    executor
  )
  return rows.length > 0
}

export function requireOwnOrder(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized' })
  }
  // Ruling 155: an owner passes freely; an employee must hold the order.
  if (isOwner(req)) return next()

  const orderId = orderIdFrom(req.body)
  if (!orderId) {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'no order was named',
    })
  }

  if (req.user.role === 'employee') {
    assignments
      .assertEmployeeHoldsSubject('order', orderId, req.user.id)
      .then(() => next())
      .catch(next)
    return
  }

  orderOwnedBy(orderId, req.user.id)
    .then((owned) => {
      if (!owned) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'That order is not yours',
        })
      }
      next()
    })
    .catch(next)
}

export function requireOwnOrderParam(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized' })
  }
  if (isOwner(req)) return next()

  const orderId = namedId(req.params.id ?? req.params.orderId, 'id')
  if (!orderId) {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'no order was named',
    })
  }

  if (req.user.role === 'employee') {
    assignments
      .assertEmployeeHoldsSubject('order', orderId, req.user.id)
      .then(() => next())
      .catch(next)
    return
  }

  orderOwnedBy(orderId, req.user.id)
    .then((owned) => {
      if (!owned) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'That order is not yours',
        })
      }
      next()
    })
    .catch(next)
}

export function requireOwnShipment(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Unauthorized' })
  }
  if (isOwner(req)) return next()

  const named = [
    namedId(req.params?.id, 'id'),
    namedId((req.body as { shipment_id?: unknown } | undefined)?.shipment_id, 'shipment_id'),
    namedId(req.query?.shipment_id, 'shipment_id'),
  ].filter((id): id is string => id !== null)

  const subjects = [...new Set(named)]
  if (subjects.length === 0) {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'no shipment was named',
    })
  }

  if (req.user.role === 'employee') {
    const viewer = req.user.id
    Promise.all(subjects.map((id) => assignments.assertEmployeeHolds('shipment', id, viewer)))
      .then(() => next())
      .catch(next)
    return
  }

  query(
    `SELECT count(DISTINCT fs.shipment_id)::int AS owned
       FROM fulfillments.shipments fs
       JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
       JOIN orders.orders o ON o.id = f.order_id
      WHERE fs.shipment_id = ANY($1::uuid[]) AND o.user_id = $2`,
    [subjects, req.user.id]
  )
    .then(({ rows }) => {
      if ((rows[0] as { owned?: number } | undefined)?.owned !== subjects.length) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'That shipment is not yours',
        })
      }
      next()
    })
    .catch(next)
}
