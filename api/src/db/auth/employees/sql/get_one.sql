-- One employee by their user id, enabled or not, for the owner's employee
-- screen (ruling 156).
SELECT e.id, e.user_id, e.role, e.enabled, u.name
  FROM auth.employees e
  JOIN auth.users u ON u.id = e.user_id
 WHERE e.user_id = $1
