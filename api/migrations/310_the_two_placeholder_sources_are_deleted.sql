-- THE TWO PLACEHOLDER SOURCES ARE DELETED.
--
-- Jacob decided on 2026-12-13 (item 13 of docs/waves/staging-fixes-2026-12-13.md)
-- to delete the two sources migration 277 inserted as placeholder examples:
-- neither has a client, so neither ever ticked. A read-only check on dev found
-- both disabled, neither the default, and no row in any table that references
-- spots.sources naming either of them. Staging holds two events for kitco
-- (enabled, then disabled) from an admin's toggle on 2026-10-15.
--
-- The event log of the two sources goes first: spots.source_events holds only
-- what the sources themselves did, and an event cannot outlive its source. It
-- is the one table this migration empties, and it deletes only the two ids.
--
-- The guard comes next. Every table with a foreign key to spots.sources is
-- found through pg_constraint, not from a list, so a table added later is
-- checked too. If any row of any of them names one of the two ids, the
-- migration raises and names the table and the source, and deletes nothing:
-- an explicit refusal rather than the foreign key's own 23503, so the reason
-- reads on the migrate output. Then the one history no foreign key covers:
-- spots.adjustment_history keeps the id of a source that was the active one in
-- its text columns old_value and new_value, so those are checked as well.
--
-- The migration runs in one transaction. A refusal rolls back the event log
-- delete with everything else, so a refused run changes nothing.
--
-- Idempotent: a second run finds no row to delete and no row that names one.
-- `exchange` is neither read nor written.

DO $retire$
DECLARE
  retired constant text[] := ARRAY['kitco', 'lbma'];
  fk      record;
  named   text;
BEGIN
  DELETE FROM spots.source_events WHERE source_id = ANY (retired);

  FOR fk IN
    SELECT c.conrelid::regclass::text AS tbl, a.attname::text AS col
      FROM pg_constraint c
     CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS k(attnum, refattnum)
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
      JOIN pg_attribute r ON r.attrelid = c.confrelid AND r.attnum = k.refattnum
                         AND r.attname = 'id'
     WHERE c.contype = 'f'
       AND c.confrelid = 'spots.sources'::regclass
       AND c.conparentid = 0
     ORDER BY 1, 2
  LOOP
    EXECUTE format('SELECT %1$I::text FROM %2$s WHERE %1$I = ANY ($1) LIMIT 1', fk.col, fk.tbl)
       INTO named USING retired;
    IF named IS NOT NULL THEN
      RAISE EXCEPTION
        'migration 310 refuses to delete the placeholder source %: % still has a row naming it (column %)',
        named, fk.tbl, fk.col;
    END IF;
  END LOOP;

  SELECT t.id INTO named
    FROM unnest(retired) AS t(id)
   WHERE EXISTS (SELECT 1
                   FROM spots.adjustment_history h
                  WHERE h.field = 'active_source'
                    AND t.id IN (h.old_value, h.new_value))
   ORDER BY t.id
   LIMIT 1;
  IF named IS NOT NULL THEN
    RAISE EXCEPTION
      'migration 310 refuses to delete the placeholder source %: spots.adjustment_history still has a row naming it (column old_value or new_value of an active_source change)',
      named;
  END IF;

  DELETE FROM spots.sources WHERE id = ANY (retired);
END
$retire$;
