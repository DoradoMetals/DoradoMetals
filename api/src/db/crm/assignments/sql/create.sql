-- One row per assign or reassign. assigned_to_id may be NULL: taking a lead
-- off an employee is as much a fact as giving it to one. Exactly one of the
-- four subjects is named (assignments_exactly_one_subject). rule_id names the
-- rule that chose; NULL is a manual assignment. assigned_at, created_at,
-- updated_at and the actor are all stamped by the database.
INSERT INTO crm.assignments (user_id, lead_id, order_id, refining_order_id, assigned_to_id, rule_id)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING id, user_id, lead_id, order_id, refining_order_id, assigned_to_id, rule_id,
          assigned_at, created_at, updated_at, created_by_id, updated_by_id
