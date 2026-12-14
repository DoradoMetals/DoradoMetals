-- Every assignment rule, one per subject kind (ruling 156).
SELECT r.id, r.subject_kind, r.strategy, r.enabled,
       r.created_at, r.updated_at, r.created_by_id, r.updated_by_id
  FROM crm.assignment_rules r
 ORDER BY r.subject_kind
