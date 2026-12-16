SELECT c.id, c.shipment_id, c.tracking_number, c.label_type, c.carrier_service_id, c.reason,
       to_char(c.cancelled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS cancelled_at,
       c.cancelled_by_id,
       to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
       to_char(c.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at,
       c.created_by_id, c.updated_by_id
  FROM shipping.cancelled_labels c
 WHERE c.shipment_id = $1
 ORDER BY c.cancelled_at, c.id
