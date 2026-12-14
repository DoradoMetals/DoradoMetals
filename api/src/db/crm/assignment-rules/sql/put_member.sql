-- Adds an employee to a rule, or changes their weight. weight falls back to
-- the table default when the owner omits it.
INSERT INTO crm.assignment_rule_members (rule_id, employee_user_id, weight)
VALUES ($1, $2, COALESCE($3::integer, 1))
ON CONFLICT (rule_id, employee_user_id) DO UPDATE SET weight = EXCLUDED.weight
RETURNING id, rule_id, employee_user_id, weight,
          created_at, updated_at, created_by_id, updated_by_id
