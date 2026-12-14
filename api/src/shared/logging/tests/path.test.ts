import { test } from 'vitest'
import assert from 'node:assert/strict'
import { pathOf, publicUrlOf, requestUrlOf } from '#shared/logging/path.ts'

// Made-up number in the reserved 555-01xx range.
const NUMBER = '15550100'
const USER_ID = '00000000-0000-4000-8000-000000000001'
const MARKER = 'MARK_QUERY_1'

test('a phone conversation key in a path is written by its kind', () => {
  assert.equal(pathOf(`/api/inbox/phone:+${NUMBER}/read`), '/api/inbox/phone:*/read')
})

test('an encoded phone conversation key is written by its kind, in any case', () => {
  assert.equal(pathOf(`/api/inbox/phone%3A+${NUMBER}/read`), '/api/inbox/phone:*/read')
  assert.equal(pathOf(`/api/inbox/PHONE%3a%2B${NUMBER}/read`), '/api/inbox/phone:*/read')
})

test('a phone conversation key that ends the path is written by its kind', () => {
  assert.equal(pathOf(`/api/inbox/phone:+${NUMBER}`), '/api/inbox/phone:*')
})

test('a user conversation key in a path is written whole', () => {
  assert.equal(pathOf(`/api/inbox/user:${USER_ID}/read`), `/api/inbox/user:${USER_ID}/read`)
})

test('a path with no conversation key is unchanged', () => {
  assert.equal(pathOf('/api/inbox/threads/42/read'), '/api/inbox/threads/42/read')
  assert.equal(pathOf('/api/inbox/telephone:42/read'), '/api/inbox/telephone:42/read')
  assert.equal(pathOf('/'), '/')
  assert.equal(pathOf(undefined), undefined)
})

test('the query string is cut from the path, with or without a conversation key', () => {
  assert.equal(pathOf('/a/b?key=MARK_QUERY_1'), '/a/b')
  assert.equal(
    pathOf(`/api/inbox/phone:+${NUMBER}/read?key=MARK_QUERY_1`),
    '/api/inbox/phone:*/read'
  )
})

test('a conversation key written with a percent-encoded letter is written by its kind', () => {
  assert.equal(pathOf(`/api/inbox/%70hone%3A%2B${NUMBER}/read`), '/api/inbox/phone:*/read')
  assert.equal(pathOf(`/api/inbox/phon%65%3A${NUMBER}/read`), '/api/inbox/phone:*/read')
  assert.equal(pathOf(`/api/inbox/%50HONE:${NUMBER}/read`), '/api/inbox/phone:*/read')
})

test('every conversation key of a path is written by its kind, not the first alone', () => {
  assert.equal(pathOf(`/api/a/phone:+${NUMBER}/b/phone:+15550101`), '/api/a/phone:*/b/phone:*')
  assert.equal(
    pathOf(`/api/a/phone:+${NUMBER}/b/%70hone%3A%2B15550101/c`),
    '/api/a/phone:*/b/phone:*/c'
  )
})

test('a path segment that cannot be decoded is tested as written', () => {
  assert.equal(pathOf('/api/inbox/%E0%A4%A/read'), '/api/inbox/%E0%A4%A/read')
  assert.equal(pathOf('/api/inbox/phone:%E0%A4%A1/read'), '/api/inbox/phone:*/read')
})

test('a path segment is decoded once, so a twice-encoded segment is written as it came', () => {
  assert.equal(
    pathOf(`/api/inbox/%2570hone%253A${NUMBER}/read`),
    `/api/inbox/%2570hone%253A${NUMBER}/read`
  )
})

test('a user key and a segment that only holds the word are written as they came', () => {
  assert.equal(pathOf(`/api/inbox/user:${USER_ID}/read`), `/api/inbox/user:${USER_ID}/read`)
  assert.equal(pathOf('/api/inbox/telephone:42/read'), '/api/inbox/telephone:42/read')
  assert.equal(pathOf('/api/inbox/%74elephone%3A42/read'), '/api/inbox/%74elephone%3A42/read')
})

test('a URL that does not parse and starts with a scheme is written as that scheme alone', () => {
  assert.equal(publicUrlOf(`https:u:${MARKER}@host.example:abc/a?k=${MARKER}`), 'https:')
  assert.equal(publicUrlOf(`HTTPS:u:${MARKER}@host.example:abc/a`), 'https:')
  assert.equal(publicUrlOf(`svc+v1.x-y:u:${MARKER}@host:abc/a#f`), 'svc+v1.x-y:')
})

test('a text that does not parse and has no scheme is written up to its first query or fragment mark', () => {
  assert.equal(publicUrlOf(`/a/b?k=${MARKER}#f`), '/a/b')
  assert.equal(publicUrlOf(`/a/b#f?k=${MARKER}`), '/a/b')
  assert.equal(publicUrlOf('/a/b@c?k'), '/a/b@c')
})

test('a text that does not parse and holds an at sign before its first slash is written after it', () => {
  assert.equal(publicUrlOf(`1svc:${MARKER}@host/x`), 'host/x')
  assert.equal(publicUrlOf(`//u:${MARKER}@host.example/a`), 'host.example/a')
  assert.equal(publicUrlOf(`${MARKER}@host.example/a?k=${MARKER}`), 'host.example/a')
})

test('a web URL is written as its scheme, host and path', () => {
  assert.equal(
    publicUrlOf(`https://u:${MARKER}@host.example:8443/a/b?k=${MARKER}#f`),
    'https://host.example:8443/a/b'
  )
  assert.equal(publicUrlOf(`svc:${MARKER}@host/x`), 'svc:')
})

test('a request URL joined to a base URL that does not parse is written by the same rule', () => {
  assert.equal(requestUrlOf({ url: '/a', baseURL: `https:u:${MARKER}@host.example:abc` }), 'https:')
  assert.equal(requestUrlOf({ url: `https:u:${MARKER}@host.example:abc/a?k=${MARKER}` }), 'https:')
  assert.equal(
    requestUrlOf({ url: '/a/b', baseURL: 'https://host.example/api/' }),
    'https://host.example/api/a/b'
  )
  assert.equal(requestUrlOf({}), undefined)
})

test('an at sign after a query mark or a fragment mark still ends the user-info part', () => {
  const withQuery = publicUrlOf(`//u:${MARKER}?x@host.example/a`)
  assert.equal(withQuery, 'host.example/a')
  assert.equal(withQuery.includes(MARKER), false)

  const withFragment = publicUrlOf(`//u:${MARKER}#x@host.example/a`)
  assert.equal(withFragment, 'host.example/a')
  assert.equal(withFragment.includes(MARKER), false)
})

test('an at sign inside the query string of a relative path is not a user-info part', () => {
  assert.equal(publicUrlOf('a/b?next=x@y'), 'a/b')
})

test('the last at sign before the first slash ends the user-info part', () => {
  assert.equal(publicUrlOf(`//u:p@${MARKER}@host.example/a`), 'host.example/a')
})

// A URL parser cuts leading spaces and control characters and removes each tab and
// line break, so a text that starts differently still starts with its scheme.
const READ_AS_URL = [
  { label: 'a space in front', shape: (text: string) => ` ${text}` },
  { label: 'a tab in front', shape: (text: string) => `\t${text}` },
  { label: 'U+0000 in front', shape: (text: string) => `\u0000${text}` },
  { label: 'a tab inside the scheme', shape: (text: string) => text.replace('https:', 'h\tttps:') },
]

test.each(READ_AS_URL)(
  'a text that does not parse is written as its scheme alone with $label',
  ({ shape }) => {
    assert.equal(publicUrlOf(shape(`https:u:${MARKER}@host.example:abc/a`)), 'https:')
  }
)

test.each(READ_AS_URL)(
  'a base URL that does not parse is written as its scheme alone with $label',
  ({ shape }) => {
    assert.equal(
      requestUrlOf({ url: '/a', baseURL: shape(`https:u:${MARKER}@host.example:abc`) }),
      'https:'
    )
  }
)

test('a segment that cannot be decoded is tested with an encoded colon read as a colon', () => {
  assert.equal(pathOf(`/api/inbox/phone:+${NUMBER}%/read`), '/api/inbox/phone:*/read')
  assert.equal(pathOf(`/api/inbox/phone%3A%2B${NUMBER}%/read`), '/api/inbox/phone:*/read')
  assert.equal(pathOf(`/api/inbox/PHONE%3a${NUMBER}%/read`), '/api/inbox/phone:*/read')
  assert.equal(pathOf('/api/inbox/user:1%/read'), '/api/inbox/user:1%/read')
})
