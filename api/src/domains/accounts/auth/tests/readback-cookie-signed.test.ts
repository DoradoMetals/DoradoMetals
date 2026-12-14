import { test, afterAll, afterEach } from 'vitest'
import assert from 'node:assert/strict'
import request from 'supertest'
import type { Test } from 'supertest'
import type { PoolClient } from 'pg'
import pool from '#pool'
import * as fakeSms from '#providers/twilio/fake.ts'
import * as fakeEmail from '#providers/resend/fake.ts'
import { mockSessions, restoreSessions, as, anonymous } from '#shared/testing/session.ts'
import { TEST_ACTOR } from '#shared/testing/actor.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { inPinnedTransaction } from '#shared/testing/pinned-pool.ts'
import { anEmployee, anOwner } from '#shared/testing/roles.ts'
import {
  askForCode,
  cookieWith,
  macPartOf,
  movedTo,
  plainCookie,
  signedUnderAnotherKey,
  valueOf,
  type Destination,
} from '#shared/testing/readback-cookie.ts'

// The cookie that names the destination a browser asked a code for is the
// server's own. A value the server wrote reads as before. A value it did not
// write (the destination changed, the plain form written by hand, a MAC made
// by another key) reads as no cookie at all, so the three routes that read
// it answer as they answer a caller who sent none: for the owner, for an
// employee and for a caller with no session.
//
// Answers with no cookie, as they are:
//   GET /api/account/last_code            200 {code: null}
//   GET /api/account/messages             200, the caller's own mail and texts
//                                         (an empty list with no session)
//   GET /api/account/messages/:message_id 404

await mockSessions()
const { default: app } = await import('#app')

afterEach(() => {
  fakeSms.reset()
  fakeEmail.reset()
})
afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] })

type Channel = 'sms' | 'email'

const DESTINATIONS: Record<Channel, { mine: Destination; other: Destination }> = {
  sms: {
    mine: { channel: 'sms', destination: '+15125559301' },
    other: { channel: 'sms', destination: '+15125559302' },
  },
  email: {
    mine: { channel: 'email', destination: 'readback-mine@example.com' },
    other: { channel: 'email', destination: 'readback-other@example.com' },
  },
}
const CODE = { mine: '418209', other: '732611' }
const CHANNELS: Channel[] = ['sms', 'email']

const sendMail = async (to: string, subject: string, html: string): Promise<string> =>
  (
    (await fakeEmail.transport().sendMail({ to, subject, html })) as {
      messageId: string
    }
  ).messageId

// A code waits at the destination. Returns the id of the message that holds it.
async function codeWaits(to: Destination, code: string): Promise<string> {
  if (to.channel === 'sms') {
    return (await fakeSms.send(to.destination, `${code} is your Dorado Metals code.`)).provider_sid
  }
  return sendMail(to.destination, 'Your sign-in code', `<p>${code} is your sign-in code.</p>`)
}

type Seat = {
  who: string
  run: <T>(fn: () => Promise<T>) => Promise<T>
  // The ids of the messages the caller's own account holds.
  own: string[]
}

// An owner, an employee and a caller with no session. The two people hold one
// email of their own, which a caller with no cookie still lists.
async function seats(c: PoolClient): Promise<Seat[]> {
  const owner = await anOwner(c)
  const employee = await anEmployee(c)
  const ownerMail = await sendMail(owner.email, 'Your order was received', '<p>received</p>')
  const employeeMail = await sendMail(employee.email, 'Your order was received', '<p>received</p>')
  return [
    { who: 'an owner', run: (fn) => as(owner, fn, 'owner'), own: [ownerMail] },
    { who: 'an employee', run: (fn) => as(employee, fn, 'employee'), own: [employeeMail] },
    { who: 'a caller with no session', run: (fn) => anonymous(fn), own: [] },
  ]
}

// What the browser has: a code was asked for at two destinations, by two
// browsers, and a code waits at each.
async function twoDestinations(c: PoolClient, channel: Channel) {
  const { mine, other } = DESTINATIONS[channel]
  const cookies = { mine: await askForCode(app, mine), other: await askForCode(app, other) }
  const ids = { mine: await codeWaits(mine, CODE.mine), other: await codeWaits(other, CODE.other) }
  return { mine, other, cookies, ids, seats: await seats(c) }
}

// Every seat is judged; the failures are told together.
async function eachSeat(all: Seat[], check: (seat: Seat) => Promise<void>): Promise<void> {
  const failures: string[] = []
  for (const seat of all) {
    try {
      await seat.run(() => check(seat))
    } catch (error) {
      failures.push(`${seat.who}: ${(error as Error).message.replace(/\s+/g, ' ').slice(0, 200)}`)
    }
  }
  assert.deepEqual(failures, [])
}

const withCookie = (req: Test, cookie: string | null): Test =>
  cookie ? req.set('Cookie', cookie) : req

const lastCode = (cookie: string | null) =>
  withCookie(request(app).get('/api/account/last_code'), cookie)
const list = (cookie: string | null) =>
  withCookie(request(app).get('/api/account/messages'), cookie)
const open = (id: string, cookie: string | null) =>
  withCookie(request(app).get(`/api/account/messages/${encodeURIComponent(id)}`), cookie)

const idsOf = (body: { message_id: string }[]): string[] => body.map((m) => m.message_id).sort()

// The answer of a list with no cookie: the caller's own messages and nothing
// else.
async function listsOnlyOwn(seat: Seat, cookie: string | null, what: string): Promise<void> {
  const res = await list(cookie)
  assert.equal(res.status, 200, `${what}: answered ${res.status}`)
  assert.deepEqual(idsOf(res.body), [...seat.own].sort(), `${what}: the list is not the plain one`)
}

for (const channel of CHANNELS) {
  const { mine, other } = DESTINATIONS[channel]

  // ---------------------------------------------------------------------
  // The answers with no cookie, written down.
  // ---------------------------------------------------------------------

  test(`with no cookie, last_code answers null, messages lists only the caller's own and a message to ${channel} is 404`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      await eachSeat(w.seats, async (seat) => {
        const code = await lastCode(null)
        assert.equal(code.status, 200)
        assert.deepEqual(code.body, { code: null })
        await listsOnlyOwn(seat, null, 'messages')
        const text = await open(w.ids.mine, null)
        assert.equal(text.status, 404)
        assert.equal(text.text.includes(CODE.mine), false, 'the refusal carried the code')
      })
    })
  })

  // ---------------------------------------------------------------------
  // The server's cookie, as it was set.
  // ---------------------------------------------------------------------

  test(`the cookie the server set for a code by ${channel} is read: last_code answers the code`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      await eachSeat(w.seats, async () => {
        const res = await lastCode(w.cookies.mine)
        assert.equal(res.status, 200)
        assert.deepEqual(res.body, { code: CODE.mine })
        const second = await lastCode(w.cookies.other)
        assert.deepEqual(second.body, { code: CODE.other }, 'the second browser reads its own code')
      })
    })
  })

  test(`the cookie the server set for a code by ${channel} is read: messages lists what was sent there`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      await eachSeat(w.seats, async (seat) => {
        const res = await list(w.cookies.mine)
        assert.equal(res.status, 200)
        assert.deepEqual(idsOf(res.body), [...seat.own, w.ids.mine].sort())
        const sent = res.body.find((m: { message_id: string }) => m.message_id === w.ids.mine)
        assert.equal(sent.channel, channel)
        assert.equal(sent.to, mine.destination)
      })
    })
  })

  test(`the cookie the server set for a code by ${channel} is read: a message sent there opens`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      await eachSeat(w.seats, async () => {
        const res = await open(w.ids.mine, w.cookies.mine)
        assert.equal(res.status, 200, `answered ${res.status}`)
        assert.match(res.headers['content-type'] ?? '', /text\/html/)
        assert.ok(res.text.includes(CODE.mine), 'the page does not show the code')
      })
    })
  })

  // ---------------------------------------------------------------------
  // The server's cookie with the destination changed.
  // ---------------------------------------------------------------------

  test(`the server's cookie moved to another ${channel} destination with a code waiting reads as no cookie: last_code`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      const moved = movedTo(w.cookies.mine, mine, other)
      await eachSeat(w.seats, async () => {
        const res = await lastCode(moved)
        assert.equal(res.status, 200)
        assert.equal(res.text.includes(CODE.other), false, 'the other destination code was given')
        assert.deepEqual(res.body, { code: null })
      })
    })
  })

  test(`the server's cookie moved to another ${channel} destination with a code waiting reads as no cookie: messages`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      const moved = movedTo(w.cookies.mine, mine, other)
      await eachSeat(w.seats, async (seat) => {
        const res = await list(moved)
        assert.equal(res.status, 200)
        assert.equal(
          res.body.some((m: { to: string }) => m.to === other.destination),
          false,
          'a message to the other destination was listed'
        )
        await listsOnlyOwn(seat, moved, 'messages')
      })
    })
  })

  test(`the server's cookie moved to another ${channel} destination with a code waiting reads as no cookie: a message`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      const moved = movedTo(w.cookies.mine, mine, other)
      await eachSeat(w.seats, async () => {
        const own = await open(w.ids.other, w.cookies.other)
        assert.equal(own.status, 200, 'the second browser cannot open its own message')
        const res = await open(w.ids.other, moved)
        assert.equal(res.status, 404, `answered ${res.status}`)
        assert.equal(
          res.text.includes(CODE.other),
          false,
          'the message of the other destination was shown'
        )
      })
    })
  })

  // ---------------------------------------------------------------------
  // The plain form, written by hand.
  // ---------------------------------------------------------------------

  test(`a hand-written plain ${channel} value reads as no cookie: last_code`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      await eachSeat(w.seats, async () => {
        const res = await lastCode(plainCookie(mine))
        assert.equal(res.status, 200)
        assert.equal(res.text.includes(CODE.mine), false, 'the code was given')
        assert.deepEqual(res.body, { code: null })
      })
    })
  })

  test(`a hand-written plain ${channel} value reads as no cookie: messages`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      await eachSeat(w.seats, async (seat) => {
        const res = await list(plainCookie(mine))
        assert.equal(res.status, 200)
        assert.equal(
          res.body.some((m: { to: string }) => m.to === mine.destination),
          false,
          'a message to the named destination was listed'
        )
        await listsOnlyOwn(seat, plainCookie(mine), 'messages')
      })
    })
  })

  test(`a hand-written plain ${channel} value reads as no cookie: a message`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      await eachSeat(w.seats, async () => {
        const res = await open(w.ids.mine, plainCookie(mine))
        assert.equal(res.status, 404, `answered ${res.status}`)
        assert.equal(res.text.includes(CODE.mine), false, 'the message was shown')
      })
    })
  })

  // ---------------------------------------------------------------------
  // A MAC made by another key.
  // ---------------------------------------------------------------------

  test(`a ${channel} value whose MAC is made by another key reads as no cookie: last_code`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      const signed = signedUnderAnotherKey(w.cookies.mine)
      await eachSeat(w.seats, async () => {
        const res = await lastCode(signed)
        assert.equal(res.status, 200)
        assert.equal(res.text.includes(CODE.mine), false, 'the code was given')
        assert.deepEqual(res.body, { code: null })
      })
    })
  })

  test(`a ${channel} value whose MAC is made by another key reads as no cookie: messages`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      const signed = signedUnderAnotherKey(w.cookies.mine)
      await eachSeat(w.seats, async (seat) => {
        const res = await list(signed)
        assert.equal(res.status, 200)
        assert.equal(
          res.body.some((m: { to: string }) => m.to === mine.destination),
          false,
          'a message to the named destination was listed'
        )
        await listsOnlyOwn(seat, signed, 'messages')
      })
    })
  })

  test(`a ${channel} value whose MAC is made by another key reads as no cookie: a message`, async () => {
    await inWorld(async (c) => {
      const w = await twoDestinations(c, channel)
      const signed = signedUnderAnotherKey(w.cookies.mine)
      await eachSeat(w.seats, async () => {
        const res = await open(w.ids.mine, signed)
        assert.equal(res.status, 404, `answered ${res.status}`)
        assert.equal(res.text.includes(CODE.mine), false, 'the message was shown')
      })
    })
  })
}

// ---------------------------------------------------------------------------
// The value the server writes is more than the destination.
// ---------------------------------------------------------------------------

test('the value the server sets holds the destination and a MAC part, not the plain form', async () => {
  await inWorld(async () => {
    for (const channel of CHANNELS) {
      const { mine } = DESTINATIONS[channel]
      const cookie = await askForCode(app, mine)
      const value = valueOf(cookie)
      assert.notEqual(
        value,
        `${channel}:${mine.destination}`,
        `${channel}: the value is the plain form`
      )
      macPartOf(cookie)
    }
  })
})

test('two codes asked for at the same destination give a cookie that is read', async () => {
  await inWorld(async () => {
    const { mine } = DESTINATIONS.sms
    await codeWaits(mine, CODE.mine)
    const first = await askForCode(app, mine)
    const second = await askForCode(app, mine)
    for (const cookie of [first, second]) {
      const res = await lastCode(cookie)
      assert.deepEqual(res.body, { code: CODE.mine })
    }
  })
})

test('an empty value and a value that holds no destination read as no cookie', async () => {
  await inWorld(async (c) => {
    const w = await twoDestinations(c, 'sms')
    await eachSeat(w.seats, async () => {
      for (const odd of ['', '.', 'sms', 'sms:', 'sms:.', `sms:.${'a'.repeat(43)}`]) {
        const res = await lastCode(cookieWith(odd))
        assert.equal(res.status, 200, `${JSON.stringify(odd)}: answered ${res.status}`)
        assert.deepEqual(res.body, { code: null }, JSON.stringify(odd))
      }
    })
  })
})
