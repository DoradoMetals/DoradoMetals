-- One assignment row for a subject named by kind: $1 'lead', 'order',
-- 'customer' or 'refining_order', $2 its id, $3 the assignee (NULL takes the
-- subject off everyone), $4 the rule that chose (NULL for a manual or an
-- inherited assignment). The kind picks the one subject column, which the
-- assignments_exactly_one_subject CHECK requires.
INSERT INTO crm.assignments (user_id, lead_id, order_id, refining_order_id, assigned_to_id, rule_id)
VALUES (CASE WHEN $1::text = 'customer' THEN $2::uuid END,
        CASE WHEN $1::text = 'lead' THEN $2::uuid END,
        CASE WHEN $1::text = 'order' THEN $2::uuid END,
        CASE WHEN $1::text = 'refining_order' THEN $2::uuid END,
        $3::uuid, $4::uuid)
RETURNING id, user_id, lead_id, order_id, refining_order_id, assigned_to_id, rule_id,
          assigned_at, created_at, updated_at, created_by_id, updated_by_id
