-- The ids of the owners who can sign in: an owner is out while banned, and a
-- ban counts until its expiry passes (no expiry means it does not end). Every
-- owner row is locked, banned or not, until the transaction ends, so two role
-- changes or bans that each leave "someone else" as the owner cannot both go
-- through. The lock is taken in the CTE, before the filter, so the filter
-- cannot narrow which rows are held.
WITH owners AS MATERIALIZED (
  SELECT id, banned, "banExpires" AS ban_expires
    FROM auth.users
   WHERE role = 'owner'
   ORDER BY id
     FOR UPDATE
)
SELECT id
  FROM owners
 WHERE NOT (COALESCE(banned, false) AND (ban_expires IS NULL OR ban_expires > now()))
 ORDER BY id
