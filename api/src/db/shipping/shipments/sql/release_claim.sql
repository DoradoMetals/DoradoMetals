-- A claim ends only while the shipment holds no tracking number.
UPDATE shipping.shipments
   SET shipping_status = NULL
 WHERE id = $1
   AND shipping_status = 'Label Pending'
   AND tracking_number IS NULL
RETURNING id
