-- Who a subject is assigned to, for the employee scope (ruling 155). $1 is the
-- subject kind ('lead', 'order', 'customer', 'refining_order'), $2 its id. No
-- row means no such subject; a row with a NULL assigned_to_id is unassigned.
SELECT s.assigned_to_id
  FROM (
        SELECT l.assigned_to_id FROM leads.leads l WHERE $1::text = 'lead' AND l.id = $2::uuid
        UNION ALL
        SELECT o.assigned_to_id FROM orders.orders o WHERE $1::text = 'order' AND o.id = $2::uuid
        UNION ALL
        SELECT u.assigned_to_id FROM auth.users u WHERE $1::text = 'customer' AND u.id = $2::uuid
        UNION ALL
        SELECT r.assigned_to_id FROM refining.orders r
         WHERE $1::text = 'refining_order' AND r.id = $2::uuid
       ) s
