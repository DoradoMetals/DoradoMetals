-- The scans of one label: the live label when $2 is empty, else that cancelled
-- label. The scans of every other label of the shipment stay.
WITH gone AS (
  DELETE FROM shipping.tracking
   WHERE shipment_id = $1::uuid AND cancelled_label_id IS NOT DISTINCT FROM $2::uuid
)
INSERT INTO shipping.tracking (shipment_id, cancelled_label_id, status, location, time)
SELECT $1::uuid, $2::uuid, t.status, t.location, t.time
  FROM UNNEST($3::text[], $4::text[], $5::timestamptz[]) AS t(status, location, time)
