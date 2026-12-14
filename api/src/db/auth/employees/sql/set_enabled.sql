-- Enables or disables an employee by user id. A staff user with no
-- auth.employees row yet gets one; $2 NULL leaves enabled as it is (true for
-- a new row). A disabled employee is never picked by an assignment rule.
INSERT INTO auth.employees (user_id, enabled)
VALUES ($1, COALESCE($2::boolean, true))
ON CONFLICT (user_id) DO UPDATE SET enabled = COALESCE($2::boolean, auth.employees.enabled)
RETURNING id
