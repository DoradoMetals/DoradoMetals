import type { PoolClient } from 'pg'
import { aUser, type BuiltUser } from '#shared/testing/builders/index.ts'
import { temporaryEmailFor } from '#accounts/auth/rules.ts'

export type Addressee = 'present' | 'empty email' | 'no user' | 'placeholder email'

export type Holder = Addressee | { email: string }

export const MISSING: readonly Addressee[] = ['empty email', 'no user', 'placeholder email']

export const someDigits = (): string =>
  `1512555${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`

export function customerFor(c: PoolClient, holder: Holder): Promise<BuiltUser> {
  if (typeof holder === 'object') return aUser(c, { email: holder.email })
  if (holder === 'empty email') return aUser(c, { email: '' })
  if (holder === 'placeholder email') return aUser(c, { email: temporaryEmailFor(someDigits()) })
  return aUser(c)
}

export async function settle(c: PoolClient, order_id: string, holder: Holder): Promise<void> {
  if (holder === 'no user') {
    await c.query('UPDATE orders.orders SET user_id = NULL WHERE id = $1', [order_id])
  }
}

export type Held = { pdfs: number; emails: number }

export async function heldFor(c: PoolClient, order_id: string): Promise<Held> {
  const { rows } = await c.query<Held>(
    `SELECT (SELECT count(*) FROM media.pdfs WHERE order_id = $1)::int AS pdfs,
            (SELECT count(*) FROM media.emails WHERE order_id = $1)::int AS emails`,
    [order_id]
  )
  return rows[0]!
}
