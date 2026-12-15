-- THE RATE BAND A TOTAL EARNS, as a correlated subquery to take as
-- `LEFT JOIN LATERAL <this> band ON TRUE`. The read supplies `l.metal_id` and
-- `t.total` and takes `scrap_pct` and `bullion_pct` from `band`. A band holds
-- [min_qty, max_qty): a total on the edge two bands share earns the upper one.
-- A total below the lowest band earns the lowest; a total in no band earns the
-- band of the highest min_qty; a metal with no band gives no row.
(SELECT b.scrap_pct, b.bullion_pct
   FROM (SELECT r.*,
                (t.total >= r.min_qty
                 AND (r.max_qty IS NULL OR t.total < r.max_qty)) AS holds
           FROM rates.rates r
          WHERE r.metal_id = l.metal_id) b
  ORDER BY b.holds DESC,
           CASE WHEN b.holds THEN b.min_qty END ASC NULLS LAST,
           CASE WHEN t.total < (SELECT min(r2.min_qty)
                                  FROM rates.rates r2
                                 WHERE r2.metal_id = l.metal_id)
                THEN b.min_qty END ASC NULLS LAST,
           b.min_qty DESC,
           b.id ASC
  LIMIT 1)
