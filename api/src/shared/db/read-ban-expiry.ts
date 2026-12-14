import query from '#shared/db/query.ts'
import { sqlFrom } from '#shared/db/sql.ts'
import withTransaction from '#shared/db/withTransaction.ts'

const sql = sqlFrom(import.meta.dirname)

// SQLSTATE class 22 is "data exception": the text is not a value of the type
// (a form the database has no name for, a day that is not there, an offset or a
// zone it does not know, a character it cannot hold).
const isDataException = (err: unknown): boolean => {
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' && code.startsWith('22')
}

// Asks the database to read a text as the type of the ban expiry column, in a
// statement of its own that ends before the caller's transaction begins. Returns
// the time as the database wrote it back, or null when the database does not read
// the text. Any other failure is thrown as it came.
export async function readBanExpiry(text: string): Promise<string | null> {
  try {
    return await withTransaction(async (tx) => {
      const { rows } = await query<{ expiry: string }>(sql('read_ban_expiry'), [text], tx)
      return rows[0]!.expiry
    })
  } catch (err) {
    if (isDataException(err)) return null
    throw err
  }
}
