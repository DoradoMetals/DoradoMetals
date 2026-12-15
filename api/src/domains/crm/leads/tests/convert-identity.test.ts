import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import { mockSessions, restoreSessions, asAdmin } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { aLead, aTag } from '#shared/testing/builders/index.ts'
import * as usersService from '#accounts/users/service.ts'
import { Invalid } from '#shared/errors.ts'
import type { LeadConvertBody } from '@dorado/contracts'

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inConvert = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.USERS, LOCKS.ORDERS] })

let issued = 0
const aNumber = (): string => `512555${String(160 + issued++).padStart(4, '0')}`
const dashed = (d: string): string => `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`
const parens = (d: string): string => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`
const e164 = (d: string): string => `+1${d}`

const convert = (lead_id: string, body: LeadConvertBody = {}) =>
  asAdmin(TEST_ACTOR, () => request(app).post(`/api/leads/${lead_id}/convert`).send(body))

const userRow = async (c: PoolClient, id: string) =>
  (
    await c.query<{ email: string; phone_number: string | null }>(
      `SELECT email, phone_number FROM auth.users WHERE id = $1`,
      [id]
    )
  ).rows[0]!

const convertedAt = async (c: PoolClient, lead_id: string) =>
  (
    await c.query<{ converted_at: string | null }>(
      `SELECT converted_at FROM leads.leads WHERE id = $1`,
      [lead_id]
    )
  ).rows[0]!.converted_at

const usersWith = async (c: PoolClient, column: 'email' | 'phone_number', value: string) =>
  (
    await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM auth.users WHERE ${column} = $1`, [
      value,
    ])
  ).rows[0]!.n

const messageOf = (res: { body: { error?: { message?: string } } }) => res.body.error?.message

test('a lead converted with a mixed-case, padded email and a punctuated phone gives a customer with the lower-case email and the E.164 phone', async () => {
  await inConvert(async (c) => {
    const tag = aTag()
    const digits = aNumber()
    const lead = await aLead(c, { phone: aNumber(), email: `lead${tag}@example.com` })

    const res = await convert(lead.id, {
      email: `Jane${tag}@Example.com `,
      phone: parens(digits),
    })

    assert.equal(res.status, 201, res.text)
    assert.equal(res.body.email, `jane${tag}@example.com`)
    assert.equal(res.body.phone_number, e164(digits))
    assert.deepEqual(await userRow(c, res.body.id), {
      email: `jane${tag}@example.com`,
      phone_number: e164(digits),
    })
  })
})

test('the email and the phone stored on the lead are normalised the same way', async () => {
  await inConvert(async (c) => {
    const tag = aTag()
    const digits = aNumber()
    const lead = await aLead(c, { phone: parens(digits), email: ` Jane${tag}@Example.com ` })

    const res = await convert(lead.id)

    assert.equal(res.status, 201, res.text)
    assert.deepEqual(await userRow(c, res.body.id), {
      email: `jane${tag}@example.com`,
      phone_number: e164(digits),
    })
  })
})

const SPELLINGS: ((d: string) => string)[] = [
  parens,
  dashed,
  (d) => `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`,
  (d) => d,
  (d) => `1 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`,
  (d) => `+1 ${parens(d)}`,
  e164,
  (d) => `1${d}`,
  (d) => ` ${dashed(d)} `,
]

test('every common spelling of a US number is stored as the E.164 number', async () => {
  await inConvert(async (c) => {
    for (const spell of SPELLINGS) {
      const digits = aNumber()
      const form = spell(digits)
      const lead = await aLead(c, { phone: aNumber(), email: `${aTag()}@example.com` })

      const res = await convert(lead.id, { phone: form })

      assert.equal(res.status, 201, `${JSON.stringify(form)}: ${res.text}`)
      assert.equal(
        (await userRow(c, res.body.id)).phone_number,
        e164(digits),
        `${JSON.stringify(form)} was not stored as ${e164(digits)}`
      )
    }
  })
})

test('usersService.createFromLead stores the lower-case trimmed email and the E.164 phone', async () => {
  await inConvert(async (c) => {
    const tag = aTag()
    const digits = aNumber()

    const created = await usersService.createFromLead(
      {
        name: `Normalised ${tag}`,
        email: `  Jane${tag}@Example.com `,
        phone_number: parens(digits),
      },
      c
    )

    assert.equal(created.email, `jane${tag}@example.com`)
    assert.equal(created.phone_number, e164(digits))
    assert.deepEqual(await userRow(c, created.id), {
      email: `jane${tag}@example.com`,
      phone_number: e164(digits),
    })
  })
})

test('another spelling of an email that is taken answers the same error as the same spelling', async () => {
  await inConvert(async (c) => {
    const tag = aTag()
    const spelled = `Jane${tag}@Example.com `
    const lower = `jane${tag}@example.com`
    const aLeadWith = (email: string) => aLead(c, { phone: aNumber(), email })

    const first = await convert((await aLeadWith(spelled)).id)
    assert.equal(first.status, 201, first.text)

    const same = await convert((await aLeadWith(spelled)).id)
    assert.equal(same.status, 409, same.text)
    assert.ok(messageOf(same), 'the refusal carries no message')

    for (const other of [
      lower,
      `JANE${tag.toUpperCase()}@EXAMPLE.COM`,
      ` ${spelled} `,
      spelled.trim(),
    ]) {
      const lead = await aLeadWith(other)
      const res = await convert(lead.id)

      assert.equal(res.status, same.status, `${JSON.stringify(other)}: ${res.text}`)
      assert.equal(
        messageOf(res),
        messageOf(same),
        `${JSON.stringify(other)} answered another message`
      )
      assert.equal(await convertedAt(c, lead.id), null, 'a refused lead was marked converted')
    }
    assert.equal(await usersWith(c, 'email', lower), 1, 'a second customer holds the email')
  })
})

test('another spelling of a phone that is taken answers the same error as the same spelling', async () => {
  await inConvert(async (c) => {
    const digits = aNumber()
    const aLeadWith = (phone: string) => aLead(c, { phone, email: `${aTag()}@example.com` })

    const first = await convert((await aLeadWith(parens(digits))).id)
    assert.equal(first.status, 201, first.text)

    const same = await convert((await aLeadWith(parens(digits))).id)
    assert.equal(same.status, 409, same.text)
    assert.ok(messageOf(same), 'the refusal carries no message')

    for (const other of [
      digits,
      e164(digits),
      dashed(digits),
      `1 ${parens(digits)}`,
      ` ${digits} `,
    ]) {
      const lead = await aLeadWith(other)
      const res = await convert(lead.id)

      assert.equal(res.status, same.status, `${JSON.stringify(other)}: ${res.text}`)
      assert.equal(
        messageOf(res),
        messageOf(same),
        `${JSON.stringify(other)} answered another message`
      )
      assert.equal(await convertedAt(c, lead.id), null, 'a refused lead was marked converted')
    }
    assert.equal(
      await usersWith(c, 'phone_number', e164(digits)),
      1,
      'a second customer holds the phone'
    )
  })
})

const REFUSED: [string, string][] = [
  ['seven digits', '555-0199'],
  ['nine digits', '(512) 555-019'],
  ['an international number', '+44 20 7946 0958'],
  ['no digits', 'call me'],
  ['an exchange code that starts with 0', '(512) 055-0199'],
  ['an exchange code that starts with 1', '(512) 155-0199'],
  ['an area code that starts with 1', '(112) 555-0199'],
  ['an extension', '512-555-0199 x5'],
  ['eleven digits that do not start with 1', '25125550199'],
  ['twelve digits behind a US prefix', '+1 512 555 01990'],
]

for (const [what, phone] of REFUSED) {
  test(`a phone with ${what} is refused with 422 and the lead stays unconverted`, async () => {
    await inConvert(async (c) => {
      const tag = aTag()
      const lead = await aLead(c, { phone: aNumber(), email: `${tag}@example.com` })

      const res = await convert(lead.id, { phone })

      assert.equal(res.status, 422, `answered ${res.status}: ${res.text}`)
      assert.equal(await convertedAt(c, lead.id), null, 'the lead was marked converted')
      assert.equal(await usersWith(c, 'email', `${tag}@example.com`), 0, 'a customer was written')
    })
  })
}

test('usersService.createFromLead refuses a phone that does not normalise with the invalid-value error', async () => {
  await inConvert(async (c) => {
    const tag = aTag()
    const before = await usersWith(c, 'email', `${tag}@example.com`)

    await assert.rejects(
      () =>
        usersService.createFromLead(
          { name: `Refused ${tag}`, email: `${tag}@example.com`, phone_number: '555-0199' },
          c
        ),
      (err: unknown) => err instanceof Invalid
    )

    assert.equal(await usersWith(c, 'email', `${tag}@example.com`), before)
  })
})

test('a lead stored with a phone that does not normalise is refused with 422', async () => {
  await inConvert(async (c) => {
    const lead = await aLead(c, { phone: '555-0199', email: `${aTag()}@example.com` })

    const res = await convert(lead.id)

    assert.equal(res.status, 422, `answered ${res.status}: ${res.text}`)
    assert.equal(await convertedAt(c, lead.id), null, 'the lead was marked converted')
  })
})

test('a lead with no phone converts to a customer with no phone', async () => {
  await inConvert(async (c) => {
    const tag = aTag()
    const lead = await aLead(c, { email: `${tag}@example.com` })
    await c.query(`UPDATE leads.leads SET phone = NULL WHERE id = $1`, [lead.id])

    const res = await convert(lead.id)

    assert.equal(res.status, 201, res.text)
    assert.equal((await userRow(c, res.body.id)).phone_number, null)
  })
})

test('an email that is only spaces is refused with 422 and writes no customer', async () => {
  await inConvert(async (c) => {
    const lead = await aLead(c, { phone: aNumber() })

    const res = await convert(lead.id, { email: '   ' })

    assert.equal(res.status, 422, `answered ${res.status}: ${res.text}`)
    assert.equal(await convertedAt(c, lead.id), null, 'the lead was marked converted')
  })
})

const BLANK: [string, (c: PoolClient) => Promise<{ id: string; body: LeadConvertBody }>][] = [
  [
    'a body phone that is an empty string',
    async (c) => ({ id: (await aLead(c, { phone: aNumber() })).id, body: { phone: '' } }),
  ],
  [
    'a body phone that is only spaces',
    async (c) => ({ id: (await aLead(c, { phone: aNumber() })).id, body: { phone: '   ' } }),
  ],
  [
    'a lead with no phone and no body phone',
    async (c) => {
      const lead = await aLead(c, { email: `${aTag()}@example.com` })
      await c.query(`UPDATE leads.leads SET phone = NULL WHERE id = $1`, [lead.id])
      return { id: lead.id, body: {} }
    },
  ],
]

for (const [what, make] of BLANK) {
  test(`${what} converts to a customer with no phone`, async () => {
    await inConvert(async (c) => {
      const { id, body } = await make(c)

      const res = await convert(id, body)

      assert.equal(res.status, 201, res.text)
      assert.equal((await userRow(c, res.body.id)).phone_number, null)
    })
  })
}

test('a correct phone in the body converts a lead whose stored phone does not normalise', async () => {
  await inConvert(async (c) => {
    const digits = aNumber()
    const lead = await aLead(c, { phone: '555-0199', email: `${aTag()}@example.com` })

    const res = await convert(lead.id, { phone: parens(digits) })

    assert.equal(res.status, 201, res.text)
    assert.equal((await userRow(c, res.body.id)).phone_number, e164(digits))
  })
})
