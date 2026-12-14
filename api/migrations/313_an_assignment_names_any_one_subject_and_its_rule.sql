-- runs-even-under-a-baseline: 253 carries rows, runs on a replay and adds assignments_one_subject again; this file drops it
-- AN ASSIGNMENT NAMES ANY ONE SUBJECT, AND THE RULE THAT CHOSE.
--
-- Ruling 156: every assignment, manual or automatic, writes a crm.assignments
-- row with the actor and the rule id. Orders and refiner orders are now
-- assigned as leads and customers are, so the history gains order_id and
-- refining_order_id; rule_id names the rule that picked (NULL for a manual
-- assignment by an owner).
--
-- assignments_one_subject (user XOR lead) becomes assignments_exactly_one_subject
-- over all four. Every existing row names exactly one of user or lead, so it
-- satisfies the wider check. The old check is dropped unconditionally so a
-- replay that re-adds it from genesis cannot leave it behind (see 293).
--
-- Written as 298 on the roles lane and renumbered 313 when the lane was
-- brought onto dev (genesis covers 002-310).
--
-- Three nullable columns, their foreign keys and indexes. No row is written.
-- `exchange` is untouched.

ALTER TABLE crm.assignments ADD COLUMN IF NOT EXISTS order_id uuid;
ALTER TABLE crm.assignments ADD COLUMN IF NOT EXISTS refining_order_id uuid;
ALTER TABLE crm.assignments ADD COLUMN IF NOT EXISTS rule_id uuid;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE con.conname = 'assignments_order_fk' AND c.relname = 'assignments' AND n.nspname = 'crm'
  ) THEN
    ALTER TABLE crm.assignments ADD CONSTRAINT assignments_order_fk
      FOREIGN KEY (order_id) REFERENCES orders.orders(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE con.conname = 'assignments_refining_order_fk' AND c.relname = 'assignments' AND n.nspname = 'crm'
  ) THEN
    ALTER TABLE crm.assignments ADD CONSTRAINT assignments_refining_order_fk
      FOREIGN KEY (refining_order_id) REFERENCES refining.orders(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE con.conname = 'assignments_rule_fk' AND c.relname = 'assignments' AND n.nspname = 'crm'
  ) THEN
    ALTER TABLE crm.assignments ADD CONSTRAINT assignments_rule_fk
      FOREIGN KEY (rule_id) REFERENCES crm.assignment_rules(id) ON DELETE SET NULL;
  END IF;
END $$;

ALTER TABLE crm.assignments DROP CONSTRAINT IF EXISTS assignments_one_subject;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE con.conname = 'assignments_exactly_one_subject' AND c.relname = 'assignments' AND n.nspname = 'crm'
  ) THEN
    ALTER TABLE crm.assignments ADD CONSTRAINT assignments_exactly_one_subject
      CHECK (num_nonnulls(user_id, lead_id, order_id, refining_order_id) = 1);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS assignments_order ON crm.assignments USING btree (order_id, assigned_at);
CREATE INDEX IF NOT EXISTS assignments_refining_order ON crm.assignments USING btree (refining_order_id, assigned_at);
CREATE INDEX IF NOT EXISTS assignments_rule ON crm.assignments USING btree (rule_id);
