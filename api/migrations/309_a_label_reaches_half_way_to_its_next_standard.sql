-- A LABEL REACHES HALF WAY TO ITS NEXT STANDARD, CAPPED AT 0.03 (ruling 177).
--
-- Migration 176 capped the reach at 0.02, and a payable purity half a karat
-- under its standard fell outside it: 0.563 is 0.0203 under 14K (0.5833), so a
-- shipment manifest read the bare metal for a line a refiner would call 14K.
-- The cap is 0.03 now, which puts 0.563 inside 14K and still leaves 0.55 and
-- 0.65 outside every gold standard.
--
-- The reach stays per label because the standards are not evenly spaced. It is
-- derived here from the table's own rows rather than named by label, since a
-- label is a word a screen shows (migration 303 renamed `.925` to `Sterling`):
-- half the distance to the nearest other standard of the same metal, or 0.03
-- when a metal has only one. That gives gold's five, silver's .999 and .800
-- and both palladium standards 0.03; Sterling and .900, 0.025 apart, 0.0125;
-- platinum's .950 and .900, 0.05 apart, 0.025.
--
-- Data only: the column, its default and its CHECK (which allows up to 0.05)
-- are untouched. Idempotent: a row already at its reach is not rewritten.
-- `exchange` is neither read nor written.

UPDATE metals.purity_labels p
   SET tolerance = r.reach
  FROM (
    SELECT l.id,
           LEAST(0.03, COALESCE(min(abs(n.purity - l.purity)) / 2, 0.03)) AS reach
      FROM metals.purity_labels l
      LEFT JOIN metals.purity_labels n
        ON n.metal_id = l.metal_id AND n.purity <> l.purity
     GROUP BY l.id
  ) r
 WHERE p.id = r.id
   AND p.tolerance IS DISTINCT FROM r.reach;
