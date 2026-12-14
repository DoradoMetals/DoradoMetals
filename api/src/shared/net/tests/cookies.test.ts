import { test } from 'vitest'
import assert from 'node:assert/strict'

import { readCookie, readRawCookie } from '#shared/net/cookies.ts'

// A value this process wrote is read back; a value it did not write may be
// anything a browser or a script sends. The reader never throws on it: what it
// cannot read is absent.

const NAME = 'dorado.last_code_to'

// Each makes decodeURIComponent throw.
const NOT_AN_ESCAPE = ['%E0%A4%A', '%', '%zz', '%C0%AF', '%ED%A0%80', 'sms%3A%2B1%E0%A4%A']

for (const broken of NOT_AN_ESCAPE) {
  test(`readCookie reads a value that is not a valid escape as absent: ${broken}`, () => {
    assert.equal(
      readCookie(`${NAME}=${broken}`, NAME),
      null,
      'a value that is not a valid escape is not absent'
    )
  })

  test(`readCookie reads ${broken} as absent among other cookies`, () => {
    assert.equal(readCookie(`a=1; ${NAME}=${broken}; b=2`, NAME), null)
    assert.equal(readCookie([`a=1`, `${NAME}=${broken}`], NAME), null)
  })
}

test('readCookie reads a broken value as absent after a long run of good characters', () => {
  assert.equal(readCookie(`${NAME}=${'a'.repeat(10_000)}%E0%A4%A`, NAME), null)
})

test('a broken value in one cookie does not touch another cookie', () => {
  assert.equal(readCookie(`bad=%E0%A4%A; ${NAME}=ok`, NAME), 'ok')
  assert.equal(readRawCookie(`bad=%E0%A4%A; ${NAME}=ok`, NAME), 'ok')
})

test('readCookie still decodes a value that is a valid escape', () => {
  assert.equal(
    readCookie(`${NAME}=${encodeURIComponent('sms:+15125559100')}`, NAME),
    'sms:+15125559100'
  )
  assert.equal(readCookie(`${NAME}=a%20b`, NAME), 'a b')
})

test('readRawCookie returns the value exactly as sent, escape or not', () => {
  assert.equal(readRawCookie(`${NAME}=%E0%A4%A`, NAME), '%E0%A4%A')
  assert.equal(readRawCookie(`${NAME}=sms%3A%2B1`, NAME), 'sms%3A%2B1')
})

test('a missing cookie, a missing header and an empty value are all absent', () => {
  for (const read of [readCookie, readRawCookie]) {
    assert.equal(read(undefined, NAME), null)
    assert.equal(read('', NAME), null)
    assert.equal(read('a=1; b=2', NAME), null)
    assert.equal(read(`${NAME}=`, NAME), null)
    assert.equal(read(`${NAME}`, NAME), null)
    assert.equal(read(`x${NAME}=1; ${NAME}x=2`, NAME), null, 'a longer name was matched')
  }
})

test('a duplicated cookie name does not throw and gives one of the offered values', () => {
  for (const read of [readCookie, readRawCookie]) {
    for (const header of [`${NAME}=one; ${NAME}=two`, [`${NAME}=one`, `${NAME}=two`]]) {
      const value = read(header, NAME)
      assert.ok(value === 'one' || value === 'two', `the value was ${String(value)}`)
      assert.equal(read(header, NAME), value, 'the same header gave two different answers')
    }
  }
})

test('a duplicated name where the first copy is broken does not throw', () => {
  for (const header of [`${NAME}=%E0%A4%A; ${NAME}=ok`, `${NAME}=ok; ${NAME}=%E0%A4%A`]) {
    assert.doesNotThrow(() => readCookie(header, NAME))
    assert.doesNotThrow(() => readRawCookie(header, NAME))
  }
})

test('a quoted value does not throw', () => {
  for (const read of [readCookie, readRawCookie]) {
    const value = read(`${NAME}="abc"`, NAME)
    assert.ok(value === 'abc' || value === '"abc"', `the value was ${String(value)}`)
    assert.doesNotThrow(() => read(`${NAME}="`, NAME))
    assert.doesNotThrow(() => read(`${NAME}=""`, NAME))
  }
})

test('a quoted value that is not a valid escape is read as absent', () => {
  assert.equal(readCookie(`${NAME}="%E0%A4%A"`, NAME), null)
})

test('a value of 10 kB does not throw and is returned whole', () => {
  const long = 'a'.repeat(10_000)
  assert.equal(readRawCookie(`${NAME}=${long}`, NAME), long)
  assert.equal(readCookie(`${NAME}=${long}`, NAME), long)
  assert.equal(readCookie(`${NAME}=${encodeURIComponent(long)}`, NAME), long)
})

test('a header of 10 kB of other cookies does not throw', () => {
  const noise = Array.from({ length: 500 }, (_, i) => `c${i}=${'v'.repeat(18)}`).join('; ')
  assert.ok(noise.length >= 10_000)
  assert.equal(readCookie(`${noise}; ${NAME}=ok`, NAME), 'ok')
  assert.equal(readRawCookie(`${noise}; ${NAME}=ok`, NAME), 'ok')
})
