-- Every metal's spot card trend line, in metal order: the newest 1440 minute
-- candles on the metal's resolved source (a trading day of candles, not a
-- wall-clock day), thinned here to at most $1 points. Candles are ranked from
-- the oldest; slot = floor(rank / ceil(n / $1)); a point is the newest candle
-- in its slot - its start and its close - so the newest point is always the
-- newest candle. Why not a wall-clock day: a Sunday open after a weekend left
-- 23 minutes of candles in the last 24 hours and every metal drew one point.
-- Never read from raw ticks. A metal with no candles reads an empty list; one
-- candle reads one point, two read two.
WITH resolved AS (
  SELECT r.metal_id, r.source_id, m.sort_order
    FROM spots.resolved r
    JOIN metals.metals m ON m.id = r.metal_id
),
windowed AS (
  SELECT r.metal_id,
         c.bucket_start,
         c.close,
         row_number() OVER (PARTITION BY r.metal_id ORDER BY c.bucket_start ASC) - 1 AS rank,
         count(*) OVER (PARTITION BY r.metal_id) AS n
    FROM resolved r
    CROSS JOIN LATERAL (
      SELECT c.bucket_start, c.close
        FROM spots.candles c
       WHERE c.source_id = r.source_id
         AND c.metal_id = r.metal_id
         AND c.interval = '1m'
       ORDER BY c.bucket_start DESC
       LIMIT 1440
    ) c
),
slotted AS (
  SELECT w.metal_id,
         w.bucket_start,
         w.close,
         floor(w.rank / ceil(w.n::numeric / $1::integer)) AS slot
    FROM windowed w
),
points AS (
  SELECT DISTINCT ON (s.metal_id, s.slot) s.metal_id, s.bucket_start, s.close
    FROM slotted s
   ORDER BY s.metal_id, s.slot, s.bucket_start DESC
)
SELECT r.metal_id,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('bucket_start', p.bucket_start,
                                                     'close', p.close)
                                  ORDER BY p.bucket_start ASC)
                   FROM points p
                  WHERE p.metal_id = r.metal_id), '[]'::jsonb) AS points
  FROM resolved r
 ORDER BY r.sort_order, r.metal_id
