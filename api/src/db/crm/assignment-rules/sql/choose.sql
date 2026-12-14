-- Who a new subject goes to (ruling 156). $1 subject kind ('lead', 'order',
-- 'customer'), $2 its id. One row, or none when nothing applies.
--
-- Assignment follows the relationship first: an order placed by a customer
-- who has an assignee goes to that assignee (rule_id NULL). Only a subject
-- with no parent assignee goes through its kind's rule, and only an enabled
-- rule picks. A member is eligible while they hold a staff role and no
-- auth.employees row disables them.
--
--   round_robin  each member weight times per lap, in a fixed order; the
--                rule's own count of past picks says whose turn it is
--   least_open   the member holding the fewest open subjects of this kind
--                (an unconverted lead, an order neither Cancelled nor
--                Completed, any customer); ties go to the fixed order
--   fixed        the one member (the first, if more were added)
--
-- The rule row is locked FOR UPDATE for the rest of the caller's transaction.
WITH parent AS (
  SELECT u.assigned_to_id
    FROM orders.orders o
    JOIN auth.users u ON u.id = o.user_id
   WHERE $1::text = 'order' AND o.id = $2::uuid AND u.assigned_to_id IS NOT NULL
),
rule AS (
  SELECT r.id, r.strategy
    FROM crm.assignment_rules r
   WHERE r.subject_kind::text = $1::text AND r.enabled
     -- Locks the rule row, so two subjects created at once take turns: the
     -- second waits for the first's assignment row before it counts the lap.
     FOR UPDATE OF r
),
members AS (
  SELECT m.employee_user_id, m.weight
    FROM crm.assignment_rule_members m
    JOIN rule ON rule.id = m.rule_id
    JOIN auth.users u ON u.id = m.employee_user_id AND u.role IN ('employee', 'owner')
   WHERE NOT EXISTS (SELECT 1 FROM auth.employees e
                      WHERE e.user_id = m.employee_user_id AND NOT e.enabled)
),
slots AS (
  SELECT s.employee_user_id,
         row_number() OVER (ORDER BY s.employee_user_id, s.n) - 1 AS slot,
         count(*) OVER () AS lap
    FROM (SELECT mb.employee_user_id, g.n
            FROM members mb CROSS JOIN LATERAL generate_series(1, mb.weight) AS g(n)) s
),
turn AS (
  SELECT count(*) AS taken
    FROM crm.assignments a
    JOIN rule ON rule.id = a.rule_id
),
load AS (
  SELECT mb.employee_user_id,
         CASE $1::text
           WHEN 'lead' THEN (SELECT count(*) FROM leads.leads l
                              WHERE l.assigned_to_id = mb.employee_user_id
                                AND l.converted_at IS NULL)
           WHEN 'order' THEN (SELECT count(*) FROM orders.orders o
                               WHERE o.assigned_to_id = mb.employee_user_id
                                 AND (/*__order_state__*/) NOT IN ('Cancelled', 'Completed'))
           ELSE (SELECT count(*) FROM auth.users c
                  WHERE c.assigned_to_id = mb.employee_user_id)
         END AS open_count
    FROM members mb
),
picked AS (
  SELECT rule.id AS rule_id,
         CASE rule.strategy
           WHEN 'round_robin' THEN (SELECT s.employee_user_id FROM slots s, turn
                                     WHERE s.slot = turn.taken % s.lap)
           WHEN 'least_open' THEN (SELECT ld.employee_user_id FROM load ld
                                    ORDER BY ld.open_count, ld.employee_user_id LIMIT 1)
           ELSE (SELECT mb.employee_user_id FROM members mb
                  ORDER BY mb.employee_user_id LIMIT 1)
         END AS assigned_to_id
    FROM rule
)
SELECT p.assigned_to_id, NULL::uuid AS rule_id FROM parent p
UNION ALL
SELECT pk.assigned_to_id, pk.rule_id
  FROM picked pk
 WHERE pk.assigned_to_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM parent)
 LIMIT 1
