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
import { anEmployee, anOwner } from '#shared/testing/roles.ts'
import * as images from '#db/media/images/repo.ts'

// Round 5, rule 6: an id has one meaning at the handler too. A delete names the
// image in the path, and any spelling other than the hyphenated uuid is a 400
// before the handler reads it. Postgres reads an id with its hyphens removed as
// the same uuid, so a handler that took the raw path would delete the image.

await mockSessions()
const { default: app } = await import('#app')

afterAll(async () => {
  restoreSessions()
  await pool.end()
})

const inWorld = <T>(fn: (c: PoolClient) => Promise<T>) =>
  inPinnedTransaction(fn, { actor: TEST_ACTOR.id, lock: [LOCKS.USERS] })

const stored = async (c: PoolClient, id: string): Promise<boolean> =>
  (await c.query(`SELECT 1 FROM media.images WHERE id = $1`, [id])).rowCount === 1

test('DELETE /api/images/:id with the hyphens removed, or in braces, answers 400 and the image stays', async () => {
  await inWorld(async (c) => {
    const uploader = await aUser(c)
    const employee = await anEmployee(c)
    const owner = await anOwner(c)
    const image = await images.create(
      {
        user_id: uploader.id,
        bucket: 'test-bucket',
        path: `${uploader.id}/`,
        filename: 'delete-spelling.jpg',
        mime_type: 'image/jpeg',
      },
      c
    )
    const spellings: [string, string][] = [
      ['with no hyphens', image.id.replace(/-/g, '')],
      ['in braces', `%7B${image.id}%7D`],
    ]
    for (const [who, role] of [
      [uploader, 'user'],
      [employee, 'employee'],
      [owner, 'owner'],
    ] as const) {
      await as(
        who,
        async () => {
          for (const [how, spelled] of spellings) {
            const res = await request(app).delete(`/api/images/${spelled}`)
            assert.equal(
              res.status,
              400,
              `${role} deleting the id ${how} answered ${res.status}: ${res.text}`
            )
            assert.ok(await stored(c, image.id), `${role} deleting the id ${how} removed the image`)
          }
        },
        role
      )
    }
  })
})
