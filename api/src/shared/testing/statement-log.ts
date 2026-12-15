import pool from '#pool'
import type { PoolClient, QueryResult } from 'pg'

// Test support: the statements a request sends, in the order it sends them.
// A test that proves where a read or a write sits (inside which transaction,
// before which write, on which connection) cannot ask a second connection,
// because every test runs in one transaction that is rolled back. It reads
// this log instead.

type Patchable = {
  connect: () => Promise<PoolClient>
  query: (sql: unknown, params?: unknown[]) => Promise<QueryResult>
}

// Records the text of every statement sent through the pool or through a
// client taken from it, in the order sent. BEGIN, COMMIT and ROLLBACK are
// recorded as the service sent them. `via` (when given) is filled in step with
// `log`: 'pool' for a statement sent on the pool itself, otherwise the name of
// the connection taken from the pool that sent it, one per `connect()`.
// `values` (when given) is filled in step with `log`: the parameters each
// statement was sent with.
// Returns the call that puts the pool back.
export function recordStatements(
  log: string[],
  via: string[] = [],
  values: unknown[][] = []
): () => void {
  const live = pool as unknown as Patchable
  const { connect, query } = live
  let taken = 0
  const textOf = (sql: unknown): string =>
    typeof sql === 'string' ? sql : String((sql as { text?: string })?.text ?? '')
  live.connect = async () => {
    const client = await connect()
    taken += 1
    const name = `connection ${taken}`
    return new Proxy(client, {
      get(target, prop) {
        if (prop === 'query') {
          return (sql: unknown, params?: unknown[]) => {
            log.push(textOf(sql))
            via.push(name)
            values.push(params ?? [])
            return (target.query as unknown as Patchable['query'])(sql, params)
          }
        }
        return Reflect.get(target, prop)
      },
    })
  }
  live.query = (sql, params) => {
    log.push(textOf(sql))
    via.push('pool')
    values.push(params ?? [])
    return query(sql, params)
  }
  return () => {
    live.connect = connect
    live.query = query
  }
}

export const BEGIN = /^\s*BEGIN\s*$/i
export const END = /^\s*(COMMIT|ROLLBACK)\s*$/i

// The transactions in a log: where each starts, where it ends, and how.
export function transactionsIn(log: string[]) {
  const spans: { from: number; to: number; ended: string }[] = []
  let from = -1
  log.forEach((sql, at) => {
    if (BEGIN.test(sql)) from = at
    else if (END.test(sql) && from >= 0) {
      spans.push({ from, to: at, ended: sql.trim().toUpperCase() })
      from = -1
    }
  })
  return spans
}

// Runs `effect` once, right after the first statement for which `matches`
// says yes, and before the caller gets that statement's answer. `matches` sees
// every statement in order, so it can keep its own count, and it is told
// whether a transaction was open on the connection when the statement began. A
// test uses this to put another writer's change at one exact place in a
// request: every test runs in one transaction on one connection, so a second
// connection cannot do it. The effect runs on the test's own client, so this
// hook does not see it. Returns the call that puts the pool back, and whether
// the effect ran.
export function afterStatement(
  matches: (sql: string, state: { inTransaction: boolean }) => boolean,
  effect: () => Promise<void>
): { stop: () => void; ran: () => boolean } {
  const live = pool as unknown as Patchable
  const { connect, query } = live
  const state = { inTransaction: false }
  let ran = false
  const textOf = (sql: unknown): string =>
    typeof sql === 'string' ? sql : String((sql as { text?: string })?.text ?? '')
  const watch = async (sql: unknown, run: () => Promise<QueryResult>): Promise<QueryResult> => {
    const text = textOf(sql)
    const before = { ...state }
    if (BEGIN.test(text)) state.inTransaction = true
    else if (END.test(text)) state.inTransaction = false
    const result = await run()
    if (!ran && matches(text, before)) {
      ran = true
      await effect()
    }
    return result
  }
  live.connect = async () => {
    const client = await connect()
    return new Proxy(client, {
      get(target, prop) {
        if (prop === 'query') {
          return (sql: unknown, params?: unknown[]) =>
            watch(sql, () => (target.query as unknown as Patchable['query'])(sql, params))
        }
        return Reflect.get(target, prop)
      },
    })
  }
  live.query = (sql, params) => watch(sql, () => query(sql, params))
  return {
    stop: () => {
      live.connect = connect
      live.query = query
    },
    ran: () => ran,
  }
}

// Runs `effect` once before or after the first statement `at` names; before a first statement is before BEGIN.
export function atStatement(
  at: (
    sql: string,
    state: { inTransaction: boolean },
    params: unknown[]
  ) => 'before' | 'after' | null,
  effect: () => Promise<void>
): { stop: () => void; ran: () => 'before' | 'after' | null } {
  const live = pool as unknown as Patchable
  const { connect, query } = live
  const state = { inTransaction: false }
  let ran: 'before' | 'after' | null = null
  const textOf = (sql: unknown): string =>
    typeof sql === 'string' ? sql : String((sql as { text?: string })?.text ?? '')
  const PLUMBING = /set_config\(\s*'app\.actor_id'/i
  const held = (text: string) =>
    ({
      command: text.trim().toUpperCase(),
      rowCount: null,
      oid: 0,
      rows: [],
      fields: [],
    }) as unknown as QueryResult
  const watch = (send: Patchable['query']) => {
    const waiting: [unknown, unknown[] | undefined][] = []
    const flush = async () => {
      for (const [sql, params] of waiting.splice(0)) await send(sql, params)
    }
    return async (sql: unknown, params?: unknown[]): Promise<QueryResult> => {
      const text = textOf(sql)
      const before = { ...state }
      if (BEGIN.test(text)) state.inTransaction = true
      else if (END.test(text)) state.inTransaction = false
      if (!ran && (BEGIN.test(text) || (waiting.length > 0 && PLUMBING.test(text)))) {
        waiting.push([sql, params])
        return held(text)
      }
      const when = ran ? null : at(text, before, params ?? [])
      if (when) ran = when
      if (when === 'before') await effect()
      await flush()
      const result = await send(sql, params)
      if (when === 'after') await effect()
      return result
    }
  }
  live.connect = async () => {
    const client = await connect()
    const send = watch((sql, params) =>
      (client.query as unknown as Patchable['query'])(sql, params)
    )
    return new Proxy(client, {
      get(target, prop) {
        if (prop === 'query') return send
        return Reflect.get(target, prop)
      },
    })
  }
  live.query = watch((sql, params) => query(sql, params))
  return {
    stop: () => {
      live.connect = connect
      live.query = query
    },
    ran: () => ran,
  }
}
