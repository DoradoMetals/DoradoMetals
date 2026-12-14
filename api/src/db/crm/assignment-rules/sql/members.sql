-- The employees a rule may pick.
SELECT m.id, m.rule_id, m.employee_user_id, m.weight,
       m.created_at, m.updated_at, m.created_by_id, m.updated_by_id
  FROM crm.assignment_rule_members m
 WHERE m.rule_id = $1
 ORDER BY m.employee_user_id
