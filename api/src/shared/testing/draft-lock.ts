import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { PoolClient, QueryResult } from 'pg'
import pool from '#pool'
import * as checkouts from '#db/checkout/checkouts/repo.ts'
import { aCart } from '#shared/testing/builders/checkout.ts'
import { aHandover } from '#shared/testing/builders/fulfillments.ts'
import { anAddress } from '#shared/testing/builders/places.ts'
import { aProduct, type BuiltProduct } from '#shared/testing/builders/products.ts'
import {
  carrierServiceId,
  packageId,
  paymentMethodId,
  saleServiceId,
} from '#shared/testing/builders/reference.ts'
import { aUser, type BuiltUser } from '#shared/testing/builders/users.ts'
import { END as LATER, aLocationId, type Category } from '#shared/testing/fulfillment-choices.ts'
import { BEGIN, END, atStatement, recordStatements } from '#shared/testing/statement-log.ts'
import type { FulfillmentPatchBody } from '@dorado/contracts'

export const WRITES = (sql: string): boolean =>
  /\b(INSERT\s+INTO|DELETE\s+FROM)\b|\bUPDATE\s+[\w."]+\s+(\w+\s+)?SET\b/i.test(sql)

export const LOCKS_CHECKOUT = (sql: string): boolean =>
  /\bcheckout\.checkouts\b/i.test(sql) &&
  /\bFOR\s+(UPDATE|NO\s+KEY\s+UPDATE|SHARE|KEY\s+SHARE)\b/i.test(sql) &&
  !WRITES(sql)

export const LOCKS_CHECKOUT_FOR_UPDATE = (sql: string): boolean =>
  LOCKS_CHECKOUT(sql) && /\bFOR\s+UPDATE\b/i.test(sql)

export const READS_CHECKOUT = (sql: string): boolean =>
  /\bFROM\s+checkout\.checkouts\b/i.test(sql) && !WRITES(sql)

export const LISTS_BASKET = (sql: string): boolean =>
  /\bFROM\s+checkout\.lots\b/i.test(sql) && !/\bcheckout\.checkouts\b/i.test(sql) && !WRITES(sql)

export const INSERTS_ORDER = (sql: string): boolean =>
  /\bINSERT\s+INTO\s+orders\.orders\b/i.test(sql)

const PLUMBING = (sql: string): boolean => /set_config\(\s*'app\.actor_id'/i.test(sql)

export const DRAFT_TABLES = /\b(checkout|fulfillments|shipping|payments|orders)\.\w+/i

export type Span = { from: number; to: number; via: string; ended: string }

// Each transaction in a log, on its own connection.
export function spansOf(log: string[], via: string[]): Span[] {
  const open = new Map<string, number>()
  const spans: Span[] = []
  log.forEach((sql, at) => {
    const on = via[at] ?? ''
    if (BEGIN.test(sql)) open.set(on, at)
    else if (END.test(sql) && open.has(on)) {
      spans.push({ from: open.get(on)!, to: at, via: on, ended: sql.trim().toUpperCase() })
      open.delete(on)
    }
  })
  return spans.sort((a, b) => a.from - b.from)
}

export const spanHolding = (spans: Span[], via: string[], at: number): Span | undefined =>
  spans.find((s) => s.from < at && at < s.to && s.via === via[at])

export const inside = (log: string[], span: Span): number[] =>
  log.map((_, at) => at).filter((at) => at > span.from && at < span.to && !PLUMBING(log[at]!))

export const quoted = (sql: string | undefined): string =>
  (sql ?? 'nothing').replace(/\s+/g, ' ').trim().slice(0, 140)

export function assertLockedFirst(log: string[], via: string[], span: Span, what: string): number {
  const first = inside(log, span)[0]
  assert.ok(
    first !== undefined && LOCKS_CHECKOUT_FOR_UPDATE(log[first]!),
    `${what}: the first statement after BEGIN is not the checkout FOR UPDATE: ${quoted(
      first === undefined ? undefined : log[first]
    )}`
  )
  const stray = inside(log, span).filter((at) => via[at] !== span.via)
  assert.deepEqual(
    stray.map((at) => `${via[at]}: ${quoted(log[at])}`),
    [],
    `${what}: a statement ran on another connection inside the transaction`
  )
  return first
}

// The other writer lands right before the checkout lock, or right after `read` when no lock comes first.
export function besideTheLock(
  read: (sql: string, state: { inTransaction: boolean }) => boolean,
  effect: () => Promise<void>
) {
  return atStatement((sql, state) => {
    if (LOCKS_CHECKOUT_FOR_UPDATE(sql)) return 'before'
    return read(sql, state) ? 'after' : null
  }, effect)
}

const METHOD_OF: Record<Category, string> = {
  SHIPMENT: 'CARRIER DROPOFF',
  PICKUP: 'PICKUP',
  DIRECT: 'APPOINTMENT',
}

export type PlaceableDraft = {
  person: BuiltUser
  checkout_id: string
  fulfillment_id: string
  address_id: string
}

async function choicesFor(
  c: PoolClient,
  category: Category,
  address_id: string,
  scheduled: boolean
): Promise<FulfillmentPatchBody> {
  if (category === 'PICKUP') return { pickup: { pickup_address_id: address_id, start_time: LATER } }
  if (category === 'DIRECT') {
    return { direct: { location_id: await aLocationId(c), start_time: LATER } }
  }
  return {
    shipment: {
      shipper_address_id: address_id,
      package_id: await packageId(c, 'Small Box'),
      carrier_service_id: await carrierServiceId(c, 'Express Saver'),
      ...(scheduled ? { pickup_date: '2026-09-15', pickup_time: '10:30:00' } : {}),
    },
  }
}

// A purchase checkout with one lot, a fulfillment of the category with every step chosen, and a payout row.
export async function aPlaceablePurchase(
  c: PoolClient,
  category: Category = 'SHIPMENT',
  options: {
    method?: string
    scheduled?: boolean
    payout?: boolean
    choices?: FulfillmentPatchBody
  } = {}
): Promise<PlaceableDraft> {
  const person = await aUser(c)
  const address = await anAddress(c, person)
  const cart = await aCart(c, person, { direction: 'purchase' }).withLots(1)
  const draft = await aHandover(c, cart.id, {
    method: options.method ?? METHOD_OF[category],
    choices:
      options.choices ?? (await choicesFor(c, category, address.id, options.scheduled ?? false)),
  })
  if (options.payout !== false) {
    const {
      rows: [details],
    } = await c.query<{ id: string }>(
      `INSERT INTO payments.details (user_id, account_holder, last_four)
       VALUES ($1, 'Draft Lock Test', '6789') RETURNING id`,
      [person.id]
    )
    await checkouts.update(cart.id, { payment_details_id: details!.id }, c)
  }
  return {
    person,
    checkout_id: cart.id,
    fulfillment_id: draft.fulfillment.id,
    address_id: address.id,
  }
}

// A sale checkout with one catalogue lot, a delivery chosen, a recipient address and a payment method.
export async function aPlaceableSale(
  c: PoolClient,
  options: {
    person?: BuiltUser
    funds?: number
    method?: 'CARD' | 'CREDIT'
    product?: BuiltProduct
    quantity?: number
  } = {}
): Promise<PlaceableDraft> {
  const person = options.person ?? (await aUser(c, { funds: options.funds ?? 0 }))
  const address = await anAddress(c, person, { default_shipping: !options.person })
  const product = options.product ?? (await aProduct(c))
  const cart = await aCart(c, person, { direction: 'sale' }).withBullion(
    product,
    options.quantity ?? 1
  )
  const draft = await aHandover(c, cart.id, {
    direction: 'sale',
    method: 'DROPSHIP',
    choices: { shipment: { carrier_service_id: await saleServiceId(c) } },
  })
  await checkouts.update(
    cart.id,
    {
      recipient_address_id: address.id,
      payment_method_id: await paymentMethodId(c, options.method ?? 'CREDIT', 'sale'),
    },
    c
  )
  return {
    person,
    checkout_id: cart.id,
    fulfillment_id: draft.fulfillment.id,
    address_id: address.id,
  }
}

// An open card payment of the person with no order; returns its provider reference.
export async function anOpenIntent(c: PoolClient, user_id: string): Promise<string> {
  const {
    rows: [intent],
  } = await c.query<{ id: string }>(
    `INSERT INTO payments.intents (type, status, amount_expected, user_id)
     VALUES ('order', 'requires_payment_method', 50, $1) RETURNING id`,
    [user_id]
  )
  const {
    rows: [attempt],
  } = await c.query<{ provider_ref: string }>(
    `INSERT INTO payments.attempts (id, intent_id, provider, provider_ref, amount, status)
     SELECT i.id, i.id, 'stripe', 'pi_draftlock_' || replace(i.id::text, '-', ''), 50,
            'requires_payment_method'
       FROM payments.intents i WHERE i.id = $1
     RETURNING provider_ref`,
    [intent!.id]
  )
  return attempt!.provider_ref
}

// A statement that takes a row lock on `table`: an UPDATE of it, or a read of it FOR UPDATE.
export function locksRow(sql: string, table: string): boolean {
  const name = table.replace('.', '\\.')
  if (!new RegExp(`\\b${name}\\b`, 'i').test(sql)) return false
  if (new RegExp(`\\bUPDATE\\s+${name}\\b`, 'i').test(sql)) return true
  return /\bFOR\s+UPDATE\b/i.test(sql) && !WRITES(sql)
}

type Patchable = {
  connect: () => Promise<PoolClient>
  query: (sql: unknown, params?: unknown[]) => Promise<QueryResult>
}

// The statements of the pool, their connection, their parameters and the rows each touched.
export function recorded() {
  const log: string[] = []
  const via: string[] = []
  const values: unknown[][] = []
  const counts: (number | null)[] = []
  const unrecord = recordStatements(log, via, values)
  const live = pool as unknown as Patchable
  const { connect, query } = live
  const counted =
    (run: Patchable['query']) =>
    async (sql: unknown, params?: unknown[]): Promise<QueryResult> => {
      const at = log.length
      const result = await run(sql, params)
      counts[at] = result?.rowCount ?? null
      return result
    }
  live.connect = async () => {
    const client = await connect()
    const send = counted((sql, params) =>
      (client.query as unknown as Patchable['query'])(sql, params)
    )
    return new Proxy(client, {
      get(target, prop) {
        if (prop === 'query') return send
        return Reflect.get(target, prop)
      },
    })
  }
  live.query = counted((sql, params) => query(sql, params))
  const stop = () => {
    live.connect = connect
    live.query = query
    unrecord()
  }
  return { log, via, values, counts, stop }
}

// The transaction of the first write begins with the checkout lock; before its BEGIN only a guard reads.
export function assertWriteLockedFirst(
  log: string[],
  via: string[],
  what: string,
  { guard = false }: { guard?: boolean } = {}
): Span {
  const write = log.findIndex(WRITES)
  assert.ok(write >= 0, `${what} wrote nothing`)
  const span = spanHolding(spansOf(log, via), via, write)
  assert.ok(span, `${what} wrote outside a transaction`)
  const early = log
    .slice(0, span.from)
    .filter((sql) => DRAFT_TABLES.test(sql) && (!guard || WRITES(sql)))
  assert.deepEqual(early.map(quoted), [], `${what} reached the draft before BEGIN`)
  assertLockedFirst(log, via, span, what)
  return span
}

// The placement: BEGIN first, the lock of its checkout next, the order written inside, then COMMIT.
export function assertPlacementLocksFirst(
  log: string[],
  via: string[],
  values: unknown[][],
  checkout_id: string
): Span {
  assert.ok(BEGIN.test(log[0] ?? ''), `the placement sent ${quoted(log[0])} before BEGIN`)
  const span = spansOf(log, via).find((s) => s.from === 0)
  assert.ok(span, 'the placement opened no transaction')
  assert.equal(span.ended, 'COMMIT', `the placement transaction ended in ${span.ended}`)
  const lock = assertLockedFirst(log, via, span, 'the placement')
  assert.ok(
    values[lock]!.includes(checkout_id),
    'the placement locked another checkout row than the one it places'
  )
  const write = log.findIndex(INSERTS_ORDER)
  assert.ok(write > lock && write < span.to, 'the order was written outside the locked transaction')
  return span
}

// A staff create: BEGIN first, nothing outside a transaction before the order commits, each draft transaction locked first.
export function assertStaffCreateInTransactions(log: string[], via: string[]): void {
  assert.ok(BEGIN.test(log[0] ?? ''), `the staff create sent ${quoted(log[0])} before BEGIN`)
  const spans = spansOf(log, via)
  const placed = spanHolding(spans, via, log.findIndex(INSERTS_ORDER))
  assert.ok(placed, 'the order was written outside a transaction')
  const loose = log
    .map((sql, at) => ({ sql, at }))
    .filter(({ at }) => at < placed.to && !spans.some((s) => s.from <= at && at <= s.to))
  assert.deepEqual(
    loose.map(({ sql }) => quoted(sql)),
    [],
    'the staff create sent statements outside a transaction before the order committed'
  )
  for (const span of spans.filter((s) => s.from < placed.to)) {
    if (!inside(log, span).some((at) => /\bcheckout\.\w+/i.test(log[at]!))) continue
    assertLockedFirst(log, via, span, `the staff create transaction at statement ${span.from}`)
  }
}

const LOCK_BY_FULFILLMENT = fs.readFileSync(
  path.join(
    import.meta.dirname,
    '..',
    '..',
    'db',
    'checkout',
    'checkouts',
    'sql',
    'lock_by_fulfillment.sql'
  ),
  'utf8'
)
const flat = (sql: string): string => sql.replace(/\s+/g, ' ').trim()

// Every checkout FOR UPDATE in the log is the lookup by the fulfillment id alone, and it returned no row.
export function assertLocksNoCheckout(
  log: string[],
  values: unknown[][],
  counts: (number | null)[],
  fulfillment_id: string,
  what: string
): void {
  const other = log
    .map((sql, at) => ({ sql, at }))
    .filter(({ sql }) => LOCKS_CHECKOUT(sql))
    .filter(
      ({ sql, at }) =>
        flat(sql) !== flat(LOCK_BY_FULFILLMENT) ||
        values[at]!.length !== 1 ||
        values[at]![0] !== fulfillment_id ||
        counts[at] !== 0
    )
  assert.deepEqual(
    other.map(({ sql, at }) => `${quoted(sql)} (${counts[at]} rows)`),
    [],
    `${what} locked a checkout row`
  )
}

export async function assertNoCheckoutLock(
  c: PoolClient,
  recording: { log: string[]; values: unknown[][]; counts: (number | null)[] },
  fulfillment_id: string,
  what: string
): Promise<void> {
  assertLocksNoCheckout(recording.log, recording.values, recording.counts, fulfillment_id, what)
  const { rows } = await c.query(`SELECT id FROM checkout.checkouts WHERE fulfillment_id = $1`, [
    fulfillment_id,
  ])
  assert.equal(rows.length, 0, `a checkout holds the fulfillment ${what} wrote`)
}
