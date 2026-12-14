import type { PoolClient } from 'pg'
import query from '#shared/db/query.ts'
import { sent } from '#providers/resend/fake.ts'

// What an order has been sent: the rows the email service recorded for it, and the messages
// the test mail transport took for its customer. A send made without an executor in a test
// run records no row, so the transport count is the one that sees every send.
export async function mailOf(
  c: PoolClient,
  order_id: string,
  to: string
): Promise<{ recorded: number; delivered: number }> {
  const { rows } = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM media.emails WHERE order_id = $1`,
    [order_id],
    c
  )
  return { recorded: rows[0]!.n, delivered: sent().filter((message) => message.to === to).length }
}
