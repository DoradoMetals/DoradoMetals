import { test } from 'vitest'
import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import * as authSessions from '#db/auth/sessions/repo.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { aUser } from '#shared/testing/builders/index.ts'
import { aSessionRow } from '#accounts/auth/tests/harness.ts'

// The freshness read returns the ban as one flag, `ban_in_force`, made by the
// same expression that counts the owners who can sign in: banned, and either
// no expiry or an expiry that is still ahead. The expiry itself is not
// returned, so no code has a time to compare with a clock.

const STATES: [what: string, banned: boolean | null, expires: string, inForce: boolean][] = [
  ['banned with no expiry', true, 'NULL', true],
  ['banned with an expiry ahead', true, `now() + interval '1 day'`, true],
  ['banned until infinity', true, `'infinity'`, true],
  ['banned with an expiry that has passed', true, `now() - interval '1 day'`, false],
  ['banned with an expiry of exactly now', true, 'now()', false],
  ['not banned', false, 'NULL', false],
  ['not banned, with an expiry ahead left in the row', false, `now() + interval '1 day'`, false],
  ['never banned', null, 'NULL', false],
]

type Fresh = { ban_in_force?: unknown; role?: unknown } & Record<string, unknown>

for (const [what, banned, expires, inForce] of STATES) {
  test(`${what}: the freshness read says ban_in_force is ${inForce}`, async () => {
    await inPinnedTransaction(
      async (c: PoolClient) => {
        const user = await aUser(c)
        await c.query(
          `UPDATE auth.users SET banned = $2, "banExpires" = ${expires} WHERE id = $1`,
          [user.id, banned]
        )
        const id = await aSessionRow(c, user.id)
        const fresh = (await authSessions.freshnessOf(id, c)) as unknown as Fresh
        assert.equal(fresh.ban_in_force, inForce)
        assert.equal(fresh.role, 'user')
      },
      { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
    )
  })
}

test('the freshness read holds the flag and the role, and no time', async () => {
  await inPinnedTransaction(
    async (c: PoolClient) => {
      const user = await aUser(c)
      const id = await aSessionRow(c, user.id)
      const fresh = (await authSessions.freshnessOf(id, c)) as unknown as Fresh
      assert.deepEqual(Object.keys(fresh).sort(), ['ban_in_force', 'role'])
    },
    { actor: TEST_ACTOR.id, lock: LOCKS.USERS }
  )
})
