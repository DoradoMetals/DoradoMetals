import { reportError } from '#shared/observability/report.ts'
import * as transactionsRepo from '#db/orders/transactions/repo.ts'
import * as ordersRepo from '#db/orders/repo.ts'
import * as transfers from '#db/payments/transfers/repo.ts'
import * as rules from '#orders/rules.ts'
import * as emails from '#documents/emails/service.ts'
import type { Executor } from '#shared/db/executor.ts'
import type { OrderTotalsGuard, OrderTotalsWrite } from '@dorado/contracts'

export type { OrderTotals, OrderTotalsWrite } from '@dorado/contracts'

export async function update(
  orderId: string,
  patch: OrderTotalsWrite,
  guard: OrderTotalsGuard = {},
  executor?: Executor
): Promise<boolean> {
  const written = await transactionsRepo.update(orderId, patch, guard, executor)
  if (!written && !Object.keys(guard).length) {
    reportError({
      at: 'orders.transactions.update',
      message:
        `no orders.transactions row for order ${orderId} - the ` +
        `${Object.keys(patch).join(', ')} edit was NOT recorded and the ` +
        `caller was told it succeeded`,
      extra: { order_id: orderId, fields: Object.keys(patch).join(',') },
    })
  }
  return written
}

export async function payoutRecorded(order_id: string): Promise<void> {
  await emails.sendPayoutSent(order_id)
}

// The payout method of an order is fixed once the order is cancelled or credited,
// or a payout transfer of the order stands past Not sent and Failed.
export async function assertPayoutMethodChangeable(
  order_id: string,
  executor?: Executor
): Promise<void> {
  const view = await ordersRepo.view(order_id, executor)
  rules.assertOrder(view, order_id)
  rules.assertOneMethodChangeable(view, await transfers.payoutStands(order_id, executor))
}
