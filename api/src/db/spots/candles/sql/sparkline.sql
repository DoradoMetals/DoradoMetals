-- Every metal's spot card trend line, in metal order: the day of minute
-- candles on the metal's resolved source, bucketed here to $1 points. A point
-- is the newest candle in its bucket - its start and its close. The day ends
-- at the newest minute candle, not now(), so a closed market still draws its
-- last session (the window list.sql reads for 1D). Never read from raw ticks.
-- A metal with no candles reads an empty list.
WITH newest AS (
  SELECT r.metal_id,
         r.source_id,
         m.sort_order,
         (SELECT max(c.bucket_start)
            FROM spots.candles c
           WHERE c.source_id = r.source_id
             AND c.metal_id = r.metal_id
             AND c.interval = '1m') AS at
    FROM spots.resolved r
    JOIN metals.metals m ON m.id = r.metal_id
),
slotted AS (
  SELECT n.metal_id,
         floor(extract(epoch FROM n.at - c.bucket_start) / (86400.0 / $1::integer)) AS slot,
         c.bucket_start,
         c.close
    FROM newest n
    JOIN spots.candles c
      ON c.source_id = n.source_id AND c.metal_id = n.metal_id AND c.interval = '1m'
   WHERE c.bucket_start > n.at - interval '1 day'
),
points AS (
  SELECT DISTINCT ON (s.metal_id, s.slot) s.metal_id, s.bucket_start, s.close
    FROM slotted s
   ORDER BY s.metal_id, s.slot, s.bucket_start DESC
)
SELECT n.metal_id,
       COALESCE((SELECT jsonb_agg(jsonb_build_object('bucket_start', p.bucket_start,
                                                     'close', p.close)
                                  ORDER BY p.bucket_start ASC)
                   FROM points p
                  WHERE p.metal_id = n.metal_id), '[]'::jsonb) AS points
  FROM newest n
 ORDER BY n.sort_order, n.metal_id
