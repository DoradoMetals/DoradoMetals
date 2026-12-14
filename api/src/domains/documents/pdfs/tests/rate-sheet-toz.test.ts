import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import pool from '#pool'
import * as repo from '#db/media/pdfs/repo.ts'
import { LOCKS } from '#shared/testing/locks.ts'
import { rollbackIn } from '#shared/testing/rollback.ts'
import { ozFindings, pageTexts } from '#shared/testing/toz-scan.ts'
import { buildRateSheetHtml } from '#documents/pdfs/render/documents/rate-sheet.ts'

// The Rate Sheet band heads come from `content_rate_sheet.sql`: "0–5 toz" for a
// band with two ends and "5+ toz" for the open band. These tests read the real
// bands through the repo, in a transaction that is rolled back, and write
// nothing.
afterAll(async () => {
  await pool.end()
})

const inRollback = rollbackIn({ lock: LOCKS.ORDERS })

const RANGE = /^\d[\d,]*–\d[\d,]* toz$/
const OPEN = /^\d[\d,]*\+ toz$/

test('every Rate Sheet band head reads {a}–{b} toz or {n}+ toz, and never oz', async () => {
  await inRollback(async (c) => {
    const { metals } = await repo.rateSheet(c)
    const heads = metals.flatMap((metal) => metal.columns)
    assert.ok(heads.length > 0, 'the test database holds no rate bands')
    assert.ok(
      heads.some((head) => /–/.test(head)),
      'no band with two ends in the data, so the range form was not proven'
    )
    assert.ok(
      heads.some((head) => /\+/.test(head)),
      'no open band in the data, so the {n}+ form was not proven'
    )
    for (const head of heads) {
      assert.ok(RANGE.test(head) || OPEN.test(head), `band head "${head}" does not read toz`)
      assert.ok(!/ oz$/.test(head), `band head "${head}" still reads oz`)
    }
  })
})

// The rendered page is scanned too. Its text comes from the same read, so the
// scan sees what a customer sees.
test('the rendered Rate Sheet holds no figure followed by oz, and no per oz', async () => {
  await inRollback(async (c) => {
    const doc = await repo.rateSheet(c)
    const texts = pageTexts(buildRateSheetHtml(doc))
    assert.ok(
      texts.some((text) => /^\d[\d,]*(–\d[\d,]*|\+) t?oz$/.test(text)),
      'the Rate Sheet printed no band head at all'
    )
    assert.deepEqual(ozFindings(texts), [])
  })
})
