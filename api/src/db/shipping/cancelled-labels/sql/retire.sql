-- The one statement that takes a live label off a shipment: the row is locked
-- and retired only when it holds the number $2. The label moves to a cancelled
-- label with its reason, the live scans follow it, and the shipment keeps no
-- number, file or type. Time and actor are column defaults.
WITH live AS (
  SELECT s.id, s.tracking_number, s.label, s.label_type, s.carrier_service_id
    FROM shipping.shipments s
   WHERE s.id = $1 AND s.tracking_number = $2
     FOR UPDATE
),
retired AS (
  INSERT INTO shipping.cancelled_labels
         (shipment_id, tracking_number, label, label_type, carrier_service_id, reason)
  SELECT l.id, l.tracking_number, l.label, l.label_type, l.carrier_service_id, $3
    FROM live l
  RETURNING id, shipment_id
),
scans AS (
  UPDATE shipping.tracking t
     SET cancelled_label_id = r.id
    FROM retired r
   WHERE t.shipment_id = r.shipment_id AND t.cancelled_label_id IS NULL
)
UPDATE shipping.shipments s
   SET tracking_number = NULL, label = NULL, label_type = NULL
  FROM retired r
 WHERE s.id = r.shipment_id
