import { isOwner } from '#shared/middleware/authMiddleware.ts'
import * as assignments from '#crm/assignments/service.ts'
import * as checkoutService from '#checkout/service.ts'
import * as fulfillmentService from '#logistics/fulfillments/service.ts'
import * as rules from '#logistics/fulfillments/rules.ts'
import type { Request } from 'express'

export async function requireFulfillmentOwner(req: Request, fulfillment_id: string): Promise<void> {
  // Ruling 155: an owner passes freely; an employee must hold the order the
  // fulfillment serves.
  if (isOwner(req)) return
  if (req.user?.role === 'employee') {
    return await assignments.assertEmployeeHolds('fulfillment', fulfillment_id, req.user.id)
  }
  const owner =
    (await checkoutService.ownerOfFulfillment(fulfillment_id))?.user_id ??
    (await fulfillmentService.orderOwnerOf(fulfillment_id))
  rules.assertOwnedDraft(owner, req.user?.id ?? null, fulfillment_id)
}
