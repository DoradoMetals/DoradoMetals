import assert from 'node:assert/strict'
import type { PoolClient } from 'pg'
import * as rates from '#db/rates/repo.ts'
import type { MetalName } from '#shared/testing/builders/reference.ts'
import type { RateBandInput } from '@dorado/contracts'

export type Band = RateBandInput

const band = (
  min_qty: number,
  max_qty: number | null,
  scrap_pct: number,
  bullion_pct: number
): Band => ({ min_qty, max_qty, scrap_pct, bullion_pct })

export const BANDS = {
  stairs: [band(0, 5, 0.8, 0.82), band(5, 10, 0.86, 0.88), band(10, null, 0.92, 0.94)],
  floor: [band(2, 5, 0.8, 0.82), band(5, 10, 0.86, 0.88), band(10, null, 0.92, 0.94)],
  capped: [band(0, 5, 0.8, 0.82), band(5, 10, 0.86, 0.88)],
  gap: [band(0, 5, 0.8, 0.82), band(7, null, 0.86, 0.88)],
  threeCapped: [band(0, 5, 0.8, 0.82), band(5, 10, 0.86, 0.88), band(10, 20, 0.92, 0.94)],
  threeGap: [band(0, 5, 0.8, 0.82), band(5, 10, 0.86, 0.88), band(12, null, 0.92, 0.94)],
  silver: [band(0, 5, 0.6, 0.62), band(5, 10, 0.66, 0.68), band(10, null, 0.72, 0.74)],
} satisfies Record<string, Band[]>

export async function setBands(
  c: PoolClient,
  metal_id: MetalName,
  bands: Band[],
  middleId?: number
): Promise<void> {
  await rates.replaceBands(metal_id, bands, c)
  if (middleId !== undefined) await giveMiddleId(c, metal_id, bands, middleId)
  const { rows } = await c.query(
    `SELECT min_qty::float8 AS min_qty, max_qty::float8 AS max_qty, scrap_pct::float8 AS scrap_pct,
            bullion_pct::float8 AS bullion_pct
       FROM rates.rates WHERE metal_id = $1 ORDER BY min_qty`,
    [metal_id]
  )
  assert.deepEqual(rows, bands, `the ${metal_id} bands the test wrote are not what the table holds`)
}

// the lowest id goes to the middle band, the middle id to `held`, the highest to the third
async function giveMiddleId(
  c: PoolClient,
  metal_id: MetalName,
  bands: Band[],
  held: number
): Promise<void> {
  assert.equal(bands.length, 3, 'the middle id is given among three bands')
  const { rows } = await c.query<{ id: string }>(
    `SELECT id FROM rates.rates WHERE metal_id = $1 ORDER BY id`,
    [metal_id]
  )
  const ids = rows.map((row) => row.id)
  await c.query(
    `UPDATE rates.rates r SET min_qty = 1000 + s.seat, max_qty = 1000.5 + s.seat
       FROM unnest($1::uuid[], $2::int[]) AS s(id, seat)
      WHERE r.id = s.id`,
    [ids, [0, 1, 2]]
  )
  assert.notEqual(held, 1, 'the middle band holds the lowest id, so it cannot be the paid one')
  const seats = [1, held, 2 - held].map((i) => bands[i]!)
  await c.query(
    `UPDATE rates.rates r
        SET min_qty = s.min_qty, max_qty = s.max_qty,
            scrap_pct = s.scrap_pct, bullion_pct = s.bullion_pct
       FROM unnest($1::uuid[], $2::numeric[], $3::numeric[], $4::numeric[], $5::numeric[])
            AS s(id, min_qty, max_qty, scrap_pct, bullion_pct)
      WHERE r.id = s.id`,
    [
      ids,
      seats.map((b) => b.min_qty),
      seats.map((b) => b.max_qty),
      seats.map((b) => b.scrap_pct),
      seats.map((b) => b.bullion_pct),
    ]
  )
}

export async function minQtysByAscendingId(c: PoolClient, metal_id: MetalName): Promise<number[]> {
  const { rows } = await c.query<{ min_qty: number }>(
    `SELECT min_qty::float8 AS min_qty FROM rates.rates WHERE metal_id = $1 ORDER BY id`,
    [metal_id]
  )
  return rows.map((row) => row.min_qty)
}
