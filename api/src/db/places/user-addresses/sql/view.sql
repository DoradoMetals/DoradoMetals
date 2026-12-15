SELECT to_jsonb(a)
       || jsonb_build_object(
            'created_at', to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'updated_at', to_char(a.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
         AS address,
       jsonb_build_object(
         'address_id', ua.address_id,
         'user_id', ua.user_id,
         'recipient_name', ua.recipient_name,
         'label', ua.label,
         'default_shipping', ua.default_shipping) AS user_address,
       EXISTS (SELECT 1
                 FROM (SELECT oa.order_id
                         FROM orders.addresses oa
                        WHERE oa.source_address_id = a.id
                       UNION ALL
                       SELECT f.order_id
                         FROM shipping.shipments s
                         JOIN fulfillments.shipments fs ON fs.shipment_id = s.id
                         JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
                        WHERE s.shipper_address_id = a.id
                           OR s.recipient_address_id = a.id
                       UNION ALL
                       SELECT f.order_id
                         FROM fulfillments.pickups p
                         JOIN fulfillments.fulfillments f ON f.id = p.fulfillment_id
                        WHERE p.pickup_address_id = a.id) used
                 JOIN orders.orders o ON o.id = used.order_id
                WHERE o.user_id = ua.user_id
                  AND /*__order_state__*/ NOT IN ('Completed', 'Cancelled')) AS locked
  FROM places.user_addresses ua
  JOIN places.addresses a ON a.id = ua.address_id
 WHERE ua.user_id = $1::uuid
   AND ($2::uuid IS NULL OR ua.address_id = $2::uuid)
 ORDER BY ua.default_shipping DESC, ua.recipient_name ASC NULLS FIRST, a.id ASC
