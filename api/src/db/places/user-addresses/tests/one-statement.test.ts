import { test } from 'vitest'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFileSync, readdirSync } from 'node:fs'

const SRC = path.resolve(import.meta.dirname, '..', '..', '..', '..')

const filesUnder = (dir: string, ext: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(ext) && !e.parentPath.includes('/tests'))
    .map((e) => path.join(e.parentPath, e.name))

test('the view is the one statement under db/places that derives an order state', () => {
  const spelling = filesUnder(path.join(SRC, 'db', 'places'), '.sql')
    .filter((file) => readFileSync(file, 'utf8').includes('__order_state__'))
    .map((file) => path.relative(SRC, file))
    .sort()

  assert.deepEqual(spelling, ['db/places/user-addresses/sql/view.sql'])
})

test('the edit and the delete refuse on the locked of the entry they read', () => {
  const callArguments = filesUnder(path.join(SRC, 'domains'), '.ts').flatMap((file) =>
    [
      ...readFileSync(file, 'utf8').matchAll(/(?<!function )assertNotOnAnActiveOrder\(([^,)]*)/g),
    ].map((match) => match[1]!.trim())
  )

  assert.equal(callArguments.length, 2, 'the lock is asked in other places than edit and delete')
  for (const argument of callArguments) {
    assert.match(argument, /\.locked$/, `the lock is asked of ${argument}, not of the view`)
  }
})
