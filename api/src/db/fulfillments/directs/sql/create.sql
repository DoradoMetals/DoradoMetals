-- $2 is the location when the caller names one; with none named, the office
-- when exactly one office exists.
WITH offices AS (
  SELECT l.id
    FROM places.locations l
   WHERE /*__office__*/
)
INSERT INTO fulfillments.directs
       (fulfillment_id, location_id, assigned_employee_id, is_appointment,
        start_time, end_time)
VALUES ($1,
        COALESCE($2::uuid, (SELECT o.id FROM offices o WHERE (SELECT count(*) FROM offices) = 1)),
        $3, $4, $5, $6)
RETURNING id, fulfillment_id, location_id, assigned_employee_id, is_appointment,
          start_time, end_time
