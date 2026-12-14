import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { Response } from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { anEmployee, anOwner } from '#shared/testing/roles.ts'

// Round 5 adds to this file: the count is of owners who can sign in (rule 4),
// and the rule holds when the only owner is named in upper case (rule 5).
//
// Round 4, rule 4: there is always an owner. A role change that leaves no
// owner answers 409 and writes nothing, on the employee route and on the user
// route. The test database may hold owners of its own, so each test demotes
// them inside its transaction (rolled back) to be exact about how many owners
// there are.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] })

// The one owner there is, as far as this transaction can see.
async function theOnlyOwner(c: PoolClient) {
  const owner = await anOwner(c)
  await c.query(`UPDATE auth.users SET role = 'user' WHERE role = 'owner' AND id <> $1`, [owner.id])
  assert.equal(await owners(c), 1, 'the fixture holds more than one owner')
  return owner
}

const owners = async (c: PoolClient): Promise<number> =>
  (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM auth.users WHERE role = 'owner'`))
    .rows[0]!.n

const roleOf = async (c: PoolClient, id: string): Promise<string | null> =>
  (await c.query<{ role: string | null }>(`SELECT role FROM auth.users WHERE id = $1`, [id]))
    .rows[0]!.role

const rowsOf = async (c: PoolClient, id: string): Promise<string> =>
  JSON.stringify(
    (await c.query(`SELECT role, enabled FROM auth.employees WHERE user_id = $1 ORDER BY id`, [id]))
      .rows
  )

const ROUTES: [string, (id: string, role: string) => Promise<Response>][] = [
  [
    'PATCH /api/employees/:id',
    (id, role) => request(app).patch(`/api/employees/${id}`).send({ role }),
  ],
  ['PATCH /api/users/:id', (id, role) => request(app).patch(`/api/users/${id}`).send({ role })],
]

for (const [route, patch] of ROUTES) {
  test(`${route}: the only owner does not move themself off the owner role, and nothing is written`, async () => {
    await inWorld(async (c) => {
      const owner = await theOnlyOwner(c)
      const before = await rowsOf(c, owner.id)
      await as(
        owner,
        async () => {
          for (const role of ['user', 'verified_user', 'employee']) {
            const res = await patch(owner.id, role)
            assert.equal(res.status, 409, `role ${role} answered ${res.status}: ${res.text}`)
            assert.equal(await roleOf(c, owner.id), 'owner', `role ${role} changed the owner`)
            assert.equal(await owners(c), 1, `role ${role} left no owner`)
            assert.equal(await rowsOf(c, owner.id), before, `role ${role} wrote an employee row`)
          }
        },
        'owner'
      )
    })
  })

  test(`${route}: the only owner naming the owner role for themself leaves an owner and is accepted`, async () => {
    await inWorld(async (c) => {
      const owner = await theOnlyOwner(c)
      await as(
        owner,
        async () => {
          const res = await patch(owner.id, 'owner')
          assert.equal(res.status, 200, res.text)
          assert.equal(await roleOf(c, owner.id), 'owner')
        },
        'owner'
      )
    })
  })

  test(`${route}: with a second owner an owner may step down, and then the last one may not`, async () => {
    await inWorld(async (c) => {
      const first = await theOnlyOwner(c)
      const second = await anOwner(c)
      await as(
        first,
        async () => {
          const down = await patch(first.id, 'employee')
          assert.equal(
            down.status,
            200,
            `stepping down with a second owner answered ${down.status}: ${down.text}`
          )
          assert.equal(await roleOf(c, first.id), 'employee')
        },
        'owner'
      )
      await as(
        second,
        async () => {
          const refused = await patch(second.id, 'user')
          assert.equal(
            refused.status,
            409,
            `the last owner answered ${refused.status}: ${refused.text}`
          )
          assert.equal(await roleOf(c, second.id), 'owner')
          assert.equal(await owners(c), 1)
        },
        'owner'
      )
    })
  })

  test(`${route}: an owner may move another person off the owner role while another owner remains`, async () => {
    await inWorld(async (c) => {
      const owner = await theOnlyOwner(c)
      const other = await anOwner(c)
      await as(
        owner,
        async () => {
          const res = await patch(other.id, 'user')
          assert.equal(res.status, 200, res.text)
          assert.equal(await roleOf(c, other.id), 'user')
          assert.equal(await owners(c), 1)
        },
        'owner'
      )
    })
  })
}

test('a new owner named by the only owner makes the only owner free to step down', async () => {
  await inWorld(async (c) => {
    const owner = await theOnlyOwner(c)
    const colleague = await anEmployee(c)
    await as(
      owner,
      async () => {
        const up = await request(app)
          .patch(`/api/employees/${colleague.id}`)
          .send({ role: 'owner' })
        assert.equal(up.status, 200, up.text)
        assert.equal(await owners(c), 2)
        const down = await request(app)
          .patch(`/api/employees/${owner.id}`)
          .send({ role: 'employee' })
        assert.equal(down.status, 200, down.text)
        assert.equal(await owners(c), 1)
      },
      'owner'
    )
  })
})

// Round 5, rule 4: the last-owner rule counts owners who can sign in. A banned
// owner is not counted, so banning the only owner who can sign in, or changing
// a role so that only banned owners are left, answers 409 and writes nothing.
const REASON = 'banned by the last-owner test'

const ban = (id: string) =>
  request(app).patch(`/api/users/${id}`).send({ banned: true, ban_reason: REASON })

const isBanned = async (c: PoolClient, id: string): Promise<boolean | null> =>
  (await c.query<{ banned: boolean | null }>(`SELECT banned FROM auth.users WHERE id = $1`, [id]))
    .rows[0]!.banned

async function aBannedOwner(c: PoolClient) {
  const owner = await anOwner(c)
  await c.query(`UPDATE auth.users SET banned = true, "banReason" = $2 WHERE id = $1`, [
    owner.id,
    REASON,
  ])
  return owner
}

test('PATCH /api/users/:id: the only owner is not banned', async () => {
  await inWorld(async (c) => {
    const only = await theOnlyOwner(c)
    await as(
      only,
      async () => {
        const res = await ban(only.id)
        assert.equal(res.status, 409, `banning the only owner answered ${res.status}: ${res.text}`)
        assert.notEqual(await isBanned(c, only.id), true, 'the only owner was banned')
      },
      'owner'
    )
  })
})

test('PATCH /api/users/:id: the only owner who can sign in is not banned, beside a banned owner', async () => {
  await inWorld(async (c) => {
    const only = await theOnlyOwner(c)
    const gone = await aBannedOwner(c)
    await as(
      only,
      async () => {
        const res = await ban(only.id)
        assert.equal(
          res.status,
          409,
          `banning the only owner who can sign in, beside a banned owner, answered ${res.status}: ${res.text}`
        )
        assert.notEqual(
          await isBanned(c, only.id),
          true,
          'the only owner who can sign in was banned'
        )
        assert.equal(await isBanned(c, gone.id), true, 'the fixture lost its banned owner')
      },
      'owner'
    )
  })
})

test('PATCH /api/users/:id: an owner may ban another owner while an owner who can sign in remains', async () => {
  await inWorld(async (c) => {
    const first = await theOnlyOwner(c)
    const second = await anOwner(c)
    await as(
      first,
      async () => {
        const res = await ban(second.id)
        assert.equal(res.status, 200, `an ordinary ban answered ${res.status}: ${res.text}`)
        assert.equal(await isBanned(c, second.id), true, 'the ban was not written')
        assert.equal(await roleOf(c, second.id), 'owner', 'a ban changed the role')
      },
      'owner'
    )
  })
})

for (const [route, patch] of ROUTES) {
  test(`${route}: an owner who can sign in does not step down while the only other owner is banned`, async () => {
    await inWorld(async (c) => {
      const first = await theOnlyOwner(c)
      const second = await aBannedOwner(c)
      const before = await rowsOf(c, first.id)
      await as(
        first,
        async () => {
          const res = await patch(first.id, 'employee')
          assert.equal(
            res.status,
            409,
            `stepping down and leaving only a banned owner answered ${res.status}: ${res.text}`
          )
          assert.equal(
            await roleOf(c, first.id),
            'owner',
            'the only owner who can sign in stepped down'
          )
          assert.equal(
            await rowsOf(c, first.id),
            before,
            'a refused step down wrote an employee row'
          )
          assert.equal(await roleOf(c, second.id), 'owner')
        },
        'owner'
      )
    })
  })

  test(`${route}: an owner who can sign in moves a banned owner off the owner role`, async () => {
    await inWorld(async (c) => {
      const first = await theOnlyOwner(c)
      const second = await aBannedOwner(c)
      await as(
        first,
        async () => {
          const res = await patch(second.id, 'user')
          assert.equal(
            res.status,
            200,
            `moving a banned owner off the role answered ${res.status}: ${res.text}`
          )
          assert.equal(await roleOf(c, second.id), 'user')
          assert.equal(await roleOf(c, first.id), 'owner')
        },
        'owner'
      )
    })
  })

  // Round 5, rule 5: ids are the same id in either case.
  test(`${route}: the only owner named in upper case in the path is the same owner, and does not step down`, async () => {
    await inWorld(async (c) => {
      const owner = await theOnlyOwner(c)
      const upper = owner.id.toUpperCase()
      assert.notEqual(
        upper,
        owner.id,
        'the fixture id has no letters, so the spelling proves nothing'
      )
      await as(
        owner,
        async () => {
          for (const role of ['user', 'employee']) {
            const res = await patch(upper, role)
            assert.equal(
              res.status,
              409,
              `role ${role} for the owner in upper case answered ${res.status}: ${res.text}`
            )
            assert.equal(await roleOf(c, owner.id), 'owner', `role ${role} changed the owner`)
          }
        },
        'owner'
      )
    })
  })
}
