-- The session's user as the database holds them now, not as the cookie cached
-- them. A disabled employee (ruling 155) is read as a plain user: they keep
-- their customer reach and lose the staff one on every route, whatever the
-- guard, because the role is demoted here, at the source.
-- The ban is one flag, made by the expression that owners_who_can_sign_in uses:
-- banned, and either no expiry or an expiry that has not passed. The expiry
-- itself is not returned.
SELECT COALESCE(banned, false) AND (ban_expires IS NULL OR ban_expires > now()) AS ban_in_force,
       role
  FROM (
    SELECT u.banned,
           u."banExpires" AS ban_expires,
           CASE WHEN u.role = 'employee' AND e.enabled IS FALSE THEN 'user' ELSE u.role END AS role
      FROM auth.sessions s
      JOIN auth.users u ON u.id = s."userId"
      LEFT JOIN auth.employees e ON e.user_id = u.id
     WHERE s.id = $1
  ) AS member
