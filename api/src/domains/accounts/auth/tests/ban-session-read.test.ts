import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner } from '#shared/testing/roles.ts'
import { auth } from '#accounts/auth/client.ts'
import { sessions } from '#accounts/auth/session.ts'
import { aSessionRow } from '#accounts/auth/tests/harness.ts'
import * as authUsers from '#db/auth/users/repo.ts'

// The session read takes the ban from the database. A request that carries a
// session of a banned user is refused (403, "This account is banned") when the
// ban has no expiry, an expiry that has not passed, or the expiry `infinity`.
// It is answered when the ban's expiry has passed, and when the user is not
// banned. The ban is written into the row, as a ban that was made earlier, and
// the session is a real row; only the cookie's content is the test's own, as
// in the other session tests. An owner is out of the owners who can sign in
// exactly when the session read refuses them.

const { default: app } = await import('#app')

afterAll(async () => {
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] })

type State = {
  what: string
  banned: boolean | null
  // A SQL expression for "banExpires", written by the test and never by a request.
  expires: string
  refused: boolean
}

const STATES: State[] = [
  { what: 'banned with no expiry', banned: true, expires: 'NULL', refused: true },
  {
    what: 'banned with an expiry that has not passed',
    banned: true,
    expires: `now() + interval '1 day'`,
    refused: true,
  },
  { what: 'banned until infinity', banned: true, expires: `'infinity'`, refused: true },
  {
    what: 'banned with an expiry that has passed',
    banned: true,
    expires: `now() - interval '1 day'`,
    refused: false,
  },
  { what: 'banned with an expiry of exactly now', banned: true, expires: 'now()', refused: false },
  { what: 'banned since -infinity', banned: true, expires: `'-infinity'`, refused: false },
  { what: 'not banned', banned: false, expires: 'NULL', refused: false },
  {
    what: 'not banned, with a future expiry left in the row',
    banned: false,
    expires: `now() + interval '1 day'`,
    refused: false,
  },
  { what: 'never banned (the flag is null)', banned: null, expires: 'NULL', refused: false },
]

async function ban(c: PoolClient, user_id: string, state: State): Promise<void> {
  await c.query(
    `UPDATE auth.users SET banned = $2, "banExpires" = ${state.expires} WHERE id = $1`,
    [user_id, state.banned]
  )
}

// What the cookie said, as the other session tests have it: a user and a
// session. The session read then asks the database.
const cookieSaid = (user_id: string, session_id: string, role: string) => ({
  user: { id: user_id, role },
  session: { id: session_id, userId: user_id },
})

const asCached = async <T>(payload: unknown, fn: () => Promise<T>): Promise<T> => {
  const real = auth.api.getSession
  ;(auth.api as Record<string, unknown>).getSession = async () => payload
  try {
    return await fn()
  } finally {
    ;(auth.api as Record<string, unknown>).getSession = real
  }
}

type Who = { id: string }

async function asked(c: PoolClient, who: Who, role: string, route: string) {
  const session_id = await aSessionRow(c, who.id)
  return asCached(cookieSaid(who.id, session_id, role), () => request(app).get(route))
}

// A route behind requireUser, and a route behind requireEmployee.
const CUSTOMER_ROUTE = '/api/account/me'
const EMPLOYEE_ROUTE = '/api/employees'

for (const state of STATES) {
  const verdict = state.refused ? 'is refused with 403' : 'is answered with 200'
  test(`a customer ${state.what} ${verdict}`, async () => {
    await inWorld(async (c) => {
      const customer = await aUser(c)
      await ban(c, customer.id, state)
      const res = await asked(c, customer, 'user', CUSTOMER_ROUTE)
      assert.equal(
        res.status,
        state.refused ? 403 : 200,
        `answered ${res.status}: ${res.text.slice(0, 120)}`
      )
      if (state.refused) assert.match(String(res.body.message), /banned/i)
    })
  })

  test(`an employee ${state.what} ${verdict}`, async () => {
    await inWorld(async (c) => {
      const employee = await anEmployee(c)
      await ban(c, employee.id, state)
      const res = await asked(c, employee, 'employee', EMPLOYEE_ROUTE)
      assert.equal(
        res.status,
        state.refused ? 403 : 200,
        `answered ${res.status}: ${res.text.slice(0, 120)}`
      )
      if (state.refused) assert.match(String(res.body.message), /banned/i)
    })
  })
}

test('an owner is out of the owners who can sign in exactly when the session read refuses them', async () => {
  await inWorld(async (c) => {
    const owners: { id: string; state: State }[] = []
    for (const state of STATES) {
      const owner = await anOwner(c)
      await ban(c, owner.id, state)
      owners.push({ id: owner.id, state })
    }
    const listed = new Set(await authUsers.ownersWhoCanSignIn(c))
    const disagree: string[] = []
    for (const { id, state } of owners) {
      const session_id = await aSessionRow(c, id)
      const answer = await asCached(cookieSaid(id, session_id, 'owner'), () =>
        sessions.current(new Headers())
      )
      const refused = answer.session === null
      if (refused !== state.refused)
        disagree.push(`${state.what}: the session read refused ${refused}`)
      if (listed.has(id) === refused) {
        disagree.push(`${state.what}: listed ${listed.has(id)} and refused ${refused}`)
      }
    }
    assert.deepEqual(disagree, [])
  })
})
