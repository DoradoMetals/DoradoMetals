-- One source as every read returns it. Live / Standby / Off is a CASE and
-- never a column (ruling 112): Off is a disabled feed, Live is one some metal
-- reads, Standby is enabled and read by none. "Reads" is spots.resolved's
-- answer - the metal's override, else the default, else the next enabled
-- source in sort_order - so a metal following the default counts for it.
-- Health is a CASE too: Off is a disabled feed; Down is three failed polls in
-- a row or a feed that has never ticked; Degraded is a failed last poll or a
-- last tick older than the stale threshold; else Live. failed_polls is the run
-- of failures the source_events trigger reads (migration 268): it logs only
-- the first failure of a run, so the run length is read from the counter.
SELECT s.id,
       s.name,
       s.enabled,
       s.is_default,
       s.sort_order,
       s.last_tick_at,
       s.last_attempt_at,
       s.last_error,
       s.failed_polls,
       s.created_at,
       s.updated_at,
       s.created_by,
       s.updated_by,
       s.created_by_id,
       s.updated_by_id,
       CASE WHEN NOT s.enabled THEN 'Off'
            WHEN EXISTS (SELECT 1 FROM spots.resolved r WHERE r.source_id = s.id) THEN 'Live'
            ELSE 'Standby' END AS status,
       CASE WHEN NOT s.enabled THEN 'Off'
            WHEN s.failed_polls >= 3 OR s.last_tick_at IS NULL THEN 'Down'
            WHEN s.failed_polls > 0
              OR s.last_tick_at < now() - (SELECT make_interval(secs => ss.stale_after_seconds)
                                             FROM spots.settings ss
                                            WHERE ss.id) THEN 'Degraded'
            ELSE 'Live' END AS health,
       COALESCE((SELECT array_agg(r.metal_id ORDER BY m.sort_order, r.metal_id)
                   FROM spots.resolved r
                   JOIN metals.metals m ON m.id = r.metal_id
                  WHERE r.source_id = s.id), ARRAY[]::text[]) AS metal_ids
  FROM spots.sources s
