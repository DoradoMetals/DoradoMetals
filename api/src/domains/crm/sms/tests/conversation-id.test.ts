import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, as } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aUser, aTag } from '#shared/testing/builders/index.ts'
import { anEmployee } from '#shared/testing/roles.ts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inSms = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { lock: LOCKS.USERS, actor: TEST_ACTOR.id })

const asAdmin = <T>(fn: () => Promise<T> | T) => as({ id: TEST_ACTOR.id, role: 'owner' }, fn)

async function aText(c: PoolClient, to: string, body: string, user_id: string | null) {
  await c.query(
    `INSERT INTO crm.sms_messages
            (direction, provider, provider_sid, from_number, to_number, body, status, user_id)
     VALUES ('outbound', 'twilio', $1, '+15125550000', $2, $3, 'queued', $4)`,
    [`SMcase${aTag()}`, to, body, user_id]
  )
}

const bodiesOf = (res: { body: { body: string }[] }) => res.body.map((m) => m.body)

test('a conversation read names a customer by an id in upper case', async () => {
  await inSms(async (c) => {
    const user = await aUser(c, { phone_number: '+15125550170' })
    await aText(c, '+15125550170', 'to the customer', user.id)
    const upper = user.id.toUpperCase()
    assert.notEqual(upper, user.id, 'the fixture id has no letter to change')

    await asAdmin(async () => {
      const res = await request(app).get(`/api/sms?user_id=${upper}`)

      assert.equal(res.status, 200, res.text)
      assert.deepEqual(bodiesOf(res), ['to the customer'])
    })
  })
})

test('a conversation read answers 400 for a user_id that is not a uuid', async () => {
  await inSms(async () => {
    await asAdmin(async () => {
      for (const bad of ['not-a-uuid', '12345', 'abcdef01234567890abcdef012345678']) {
        const res = await request(app).get('/api/sms').query({ user_id: bad })
        assert.equal(res.status, 400, `${bad} answered ${res.status}: ${res.text}`)
      }
    })
  })
})

test('a user_id that is not a uuid is refused even when a number is named beside it', async () => {
  await inSms(async (c) => {
    await aText(c, '+15125550171', 'to the number', null)

    await asAdmin(async () => {
      const res = await request(app)
        .get('/api/sms')
        .query({ user_id: 'not-a-uuid', number: '+15125550171' })

      assert.equal(res.status, 400, `answered ${res.status}: ${res.text}`)
    })
  })
})

test('a conversation read by number alone answers the thread of that number', async () => {
  await inSms(async (c) => {
    await aText(c, '+15125550172', 'first', null)
    await aText(c, '+15125550172', 'second', null)

    await asAdmin(async () => {
      const res = await request(app).get('/api/sms').query({ number: '+15125550172' })

      assert.equal(res.status, 200, res.text)
      assert.deepEqual(bodiesOf(res).sort(), ['first', 'second'])
    })
  })
})

test('an employee gets 400 for a user_id that is not a uuid', async () => {
  await inSms(async (c) => {
    const employee = await anEmployee(c)

    await as(
      employee,
      async () => {
        const res = await request(app).get('/api/sms').query({ user_id: 'not-a-uuid' })
        assert.equal(res.status, 400, `answered ${res.status}: ${res.text}`)
      },
      'employee'
    )
  })
})
