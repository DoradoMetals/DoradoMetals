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
// Returns the call that puts the pool back.
export function recordStatements(log: string[], via: string[] = []): () => void {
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
