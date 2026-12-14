-- A new rule. enabled defaults to false in the table when the owner omits it,
-- so a rule assigns nothing until it is switched on.
INSERT INTO crm.assignment_rules (subject_kind, strategy, enabled)
VALUES ($1::crm.assignment_subject_kind, $2::crm.assignment_strategy, COALESCE($3::boolean, false))
RETURNING id, subject_kind, strategy, enabled,
          created_at, updated_at, created_by_id, updated_by_id
