-- Every source, or only those named in $1 when it is given: the Sources card
-- lists only the sources a provider in api/src/providers serves.
SELECT v.*
  FROM (/*__view__*/) v
 WHERE $1::text[] IS NULL OR v.id = ANY($1::text[])
 ORDER BY v.sort_order ASC, v.id ASC
