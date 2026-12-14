-- Takes an employee off a rule. The rule's history in crm.assignments stays.
DELETE FROM crm.assignment_rule_members
 WHERE rule_id = $1 AND employee_user_id = $2
