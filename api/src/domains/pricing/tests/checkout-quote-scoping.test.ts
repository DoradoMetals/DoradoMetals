import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aUser } from '#shared/testing/builders/index.ts'
import { anEmployee, anOwner, assignTo } from '#shared/testing/roles.ts'

// Round 5, rule 1: the checkout quote is scoped like the checkout. A caller
// who names a customer in `user_id` gets the quote only for a customer the
// route's guard lets them reach. The read makes the customer's checkout row
// when there is none, so a refused request must leave the table as it was.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, {
    actor: TEST_ACTOR.id,
    lock: [LOCKS.FULFILLMENTS, LOCKS.ORDERS, LOCKS.USERS],
  })

const quoteFor = (user_id: string) =>
  request(app).get('/api/quotes/checkout').query({ direction: 'purchase', user_id })

const checkoutsOf = async (c: PoolClient, user_id: string): Promise<number> =>
  (
    await c.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM checkout.checkouts WHERE user_id = $1`,
      [user_id]
    )
  ).rows[0]!.n

// An employee with a customer of their own, a colleague with one, and a
// customer nobody holds. None of the three has a checkout row yet.
async function world(c: PoolClient) {
  const me = await anEmployee(c)
  const other = await anEmployee(c)
  const owner = await anOwner(c)
  const mine = await aUser(c)
  const theirs = await aUser(c)
  const nobodys = await aUser(c)
  await assignTo(c, 'auth.users', mine.id, me.id)
  await assignTo(c, 'auth.users', theirs.id, other.id)
  for (const customer of [mine, theirs, nobodys]) {
    assert.equal(await checkoutsOf(c, customer.id), 0, 'the fixture already holds a checkout')
  }
  return { me, owner, mine, theirs, nobodys }
}

test('an employee reads the checkout quote of their own customer, in either case, and an owner reads any customer', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    await as(
      w.me,
      async () => {
        const lower = await quoteFor(w.mine.id)
        assert.equal(
          lower.status,
          200,
          `their own customer answered ${lower.status}: ${lower.text}`
        )
        assert.equal(
          await checkoutsOf(c, w.mine.id),
          1,
          'the quote of a customer who is theirs made no checkout row, so the count proves nothing'
        )
        const upper = await quoteFor(w.mine.id.toUpperCase())
        assert.equal(
          upper.status,
          200,
          `their own customer in upper case answered ${upper.status}: ${upper.text}`
        )
        assert.equal(await checkoutsOf(c, w.mine.id), 1, 'the upper-case id made a second row')
      },
      'employee'
    )
    await as(
      w.owner,
      async () => {
        for (const [what, customer] of [
          ["a colleague's customer", w.theirs],
          ['a customer nobody holds', w.nobodys],
        ] as const) {
          const res = await quoteFor(customer.id)
          assert.equal(
            res.status,
            200,
            `the owner naming ${what} answered ${res.status}: ${res.text}`
          )
          assert.equal(await checkoutsOf(c, customer.id), 1)
        }
      },
      'owner'
    )
  })
})

test('an employee naming a customer who is not theirs is refused with 403, in either case, and no checkout row is written; with no hyphens it is 400', async () => {
  await inWorld(async (c) => {
    const w = await world(c)
    const spellings: [string, (id: string) => string, number][] = [
      ['as it is', (id) => id, 403],
      ['in upper case', (id) => id.toUpperCase(), 403],
      ['with no hyphens', (id) => id.replace(/-/g, ''), 400],
    ]
    await as(
      w.me,
      async () => {
        for (const [what, customer] of [
          ["a colleague's customer", w.theirs],
          ['a customer nobody holds', w.nobodys],
        ] as const) {
          for (const [how, spellOf, status] of spellings) {
            const res = await quoteFor(spellOf(customer.id))
            assert.equal(res.status, status, `${what} ${how} answered ${res.status}: ${res.text}`)
            assert.equal(
              await checkoutsOf(c, customer.id),
              0,
              `${what} ${how} made a checkout row for the customer`
            )
          }
        }
        const own = await quoteFor(w.mine.id.replace(/-/g, ''))
        assert.equal(own.status, 400, `their own customer with no hyphens answered ${own.status}`)
        assert.equal(await checkoutsOf(c, w.mine.id), 0, 'a refused spelling made a checkout row')
      },
      'employee'
    )
  })
})
