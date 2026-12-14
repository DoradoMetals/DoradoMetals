-- ADMIN BECOMES OWNER, AND THE ROLE SET IS FENCED.
--
-- Ruling 155: the staff ladder is user < verified_user < employee < owner.
-- `admin` is renamed `owner`; nothing else about those accounts changes. The
-- CHECK then refuses any role outside the four (NULL stays allowed, as the
-- column has always been nullable).
--
-- Written as 296 on the roles lane (2026-10-16) and renumbered 311 when the
-- lane was brought onto dev, whose genesis baseline already covers 002-310.
--
-- THE GUARD COMES FIRST. Every value this file knows is mapped: `admin`
-- becomes `owner`; `user`, `verified_user`, `employee`, `owner` and NULL stay
-- as they are. Any other value (a typo, a different case, a role some tool
-- wrote) stops the migration with the values named, before a row is written,
-- and the transaction leaves auth.users exactly as it was. No value is ever
-- guessed, deleted or set to NULL. Map such a row by hand, then run again.
--
-- Idempotent: the UPDATE matches nothing on a re-run, and the CHECK is added
-- only when it is missing. Run a read-only count of `role = 'admin'` and a
-- `SELECT DISTINCT role` on production before production day (FOLLOWUPS);
-- dev held 3 `admin` rows on 2026-10-16.
--
-- One column's value rewritten on auth.users (only `admin` rows), one
-- constraint added. `exchange` is neither read nor written.

DO $$
DECLARE
  unknown text;
BEGIN
  SELECT string_agg(DISTINCT quote_literal(u.role), ', ')
    INTO unknown
    FROM auth.users u
   WHERE u.role IS NOT NULL
     AND u.role NOT IN ('user', 'verified_user', 'admin', 'employee', 'owner');
  IF unknown IS NOT NULL THEN
    RAISE EXCEPTION 'migration 311: auth.users.role holds % - not one of user, verified_user, admin, employee, owner. Nothing was changed; map those rows by hand and run again.', unknown;
  END IF;
END $$;

UPDATE auth.users SET role = 'owner' WHERE role = 'admin';

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE con.conname = 'users_role_check' AND c.relname = 'users' AND n.nspname = 'auth'
  ) THEN
    ALTER TABLE auth.users ADD CONSTRAINT users_role_check
      CHECK (role IS NULL OR role IN ('user', 'verified_user', 'employee', 'owner'));
  END IF;
END $$;
