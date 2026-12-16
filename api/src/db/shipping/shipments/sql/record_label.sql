-- The label is written only onto a claimed shipment that holds no tracking number.
UPDATE shipping.shipments
   SET tracking_number = $2,
       label = $3,
       label_type = 'Generated',
       shipping_status = 'Label Created',
       cost = COALESCE($4, cost)
 WHERE id = $1
   AND shipping_status = 'Label Pending'
   AND tracking_number IS NULL
RETURNING id
