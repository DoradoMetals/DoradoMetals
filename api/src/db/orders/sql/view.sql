SELECT to_jsonb(o)
       || jsonb_build_object(
            'created_at', to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'updated_at', to_char(o.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'cancelled_at', to_char(o.cancelled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
         AS "order",
       (SELECT to_jsonb(t)
               || jsonb_build_object(
                    'created_at', to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                    'updated_at', to_char(t.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
          FROM orders.transactions t
         WHERE t.order_id = o.id) AS totals,
       COALESCE(
         (SELECT jsonb_agg(
                   to_jsonb(ol)
                   || jsonb_build_object(
                        'created_at', to_char(ol.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                        'updated_at', to_char(ol.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                        'lot', to_jsonb(li)
                               || jsonb_build_object(
                                    'created_at', to_char(li.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                                    'updated_at', to_char(li.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                                    'product_name', b.name,
                                    -- What a lot is CALLED and what shape it is
                                    -- in. 'Scrap' for a declared lot, the
                                    -- product's own type for a catalogue one.
                                    'form', COALESCE(b.type, 'Scrap'),
                                    -- "Lot 2481-A": the order's number and a
                                    -- letter per lot, in placement order. It is
                                    -- what the admin screens and the refiner's
                                    -- paperwork quote, and it survives the move
                                    -- to a refiner order because it is derived
                                    -- from where the lot CAME FROM.
                                    'reference', 'Lot ' || o.number || '-' || chr(64 + ol.seat::int)),
                        -- PRICE IS DERIVED, NEVER STORED (ruling 120): content
                        -- x premium x spot, spot being the order's own frozen
                        -- bid (purchase) or ask (sale) once spots_locked, and
                        -- the live feed until then - matching
                        -- db/pricing/sql/order_pricing.sql exactly. `payable`
                        -- never carried spot at all - it is content x premium
                        -- alone.
                        'name', COALESCE(b.name,
                                      (SELECT p.label || ' ' || li.metal_id
                                         FROM metals.purity_labels p
                                        WHERE p.metal_id = li.metal_id
                                          AND abs(p.purity - li.purity) <= p.tolerance
                                        ORDER BY abs(p.purity - li.purity)
                                        LIMIT 1),
                                      'Scrap ' || li.metal_id),
                        'payable',
                          CASE WHEN li.content IS NULL OR li.premium IS NULL THEN NULL
                               ELSE li.content * li.premium END,
                        'price', pr.price,
                        'line_total',
                          CASE WHEN pr.price IS NULL THEN NULL
                               WHEN li.bullion_id IS NULL THEN pr.price
                               ELSE pr.price * li.quantity END,
                        -- A bullion lot is settled once an employee confirms
                        -- it; a scrap lot is settled once the refiner lot it
                        -- was batched into (inventory.lot_sources, kind
                        -- 'batch') carries a settlement, because
                        -- refining.lots is itself now a pure link.
                        'settled',
                          CASE WHEN li.bullion_id IS NOT NULL THEN li.confirmed_at IS NOT NULL
                               ELSE EXISTS (SELECT 1 FROM inventory.lot_sources ls
                                             JOIN inventory.lots rlot ON rlot.id = ls.lot_id
                                            WHERE ls.source_lot_id = ol.lot_id
                                              AND ls.kind = 'batch'
                                              AND rlot.settled_at IS NOT NULL) END,
                        'source_reference', /*__lot_source_reference__*/,
                        'refining_order_number',
                          (SELECT ro.number FROM inventory.lot_sources ls
                             JOIN refining.lots rl ON rl.lot_id = ls.lot_id AND rl.released_at IS NULL
                             JOIN refining.orders ro ON ro.id = rl.refining_order_id
                            WHERE ls.source_lot_id = ol.lot_id AND ls.kind = 'batch'
                            LIMIT 1))
                   ORDER BY ol.seat ASC)
            FROM (SELECT l.*,
                         row_number() OVER (PARTITION BY l.order_id
                                                ORDER BY l.created_at ASC, l.id ASC) AS seat
                    FROM orders.lots l
                   WHERE l.order_id = o.id) ol
            JOIN inventory.lots li ON li.id = ol.lot_id
            LEFT JOIN products.bullion b ON b.id = li.bullion_id
            LEFT JOIN orders.spots os ON os.order_id = ol.order_id AND os.metal_id = li.metal_id
            LEFT JOIN spots.resolved sp ON sp.metal_id = li.metal_id
            CROSS JOIN LATERAL (
              SELECT CASE WHEN li.content IS NULL OR li.premium IS NULL THEN NULL
                          ELSE li.content * li.premium
                               *
                                   CASE WHEN o.direction = 'sale'
                                        THEN CASE WHEN o.spots_locked THEN os.ask ELSE sp.ask END
                                        ELSE CASE WHEN o.spots_locked THEN os.bid ELSE sp.bid END END
                     END AS price
            ) pr),
         '[]'::jsonb) AS lots,
       (SELECT to_jsonb(a)
               || jsonb_build_object(
                    'created_at', to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                    'updated_at', to_char(a.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                    'source_address_id', oa.source_address_id)
          FROM orders.addresses oa
          JOIN places.addresses a ON a.id = oa.address_id
         WHERE oa.order_id = o.id) AS address,
       COALESCE(
         (SELECT jsonb_agg(
                   jsonb_build_object(
                     'id', s.id,
                     'carrier_service_id', s.carrier_service_id,
                     'package_id', s.package_id,
                     'recipient_address_id', s.recipient_address_id,
                     'shipper_address_id', s.shipper_address_id,
                     'tracking_number', s.tracking_number,
                     'delivered_at', to_char(s.delivered_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                     'shipped_at', to_char(s.shipped_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                     'est_delivery', to_char(s.est_delivery AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                     'label_type', s.label_type,
                     'label', encode(s.label, 'base64'),
                     'direction', s.direction::text,
                     'insured', s.insured,
                     'additional_coverage', s.additional_coverage,
                     'bill_return_to_customer', s.bill_return_to_customer,
                     'declared_value', s.declared_value,
                     'cost', s.cost,
                     'actual_cost', s.actual_cost,
                     'shipping_status', s.shipping_status,
                     'pickup_type', s.pickup_type,
                     'pickup_date', s.pickup_date,
                     'pickup_time', s.pickup_time,
                     'service_name',
                     (SELECT cs.name FROM shipping.services cs
                       WHERE cs.id = s.carrier_service_id),
                     'package_label',
                     (SELECT pk.label FROM shipping.packages pk
                       WHERE pk.id = s.package_id),
                     'created_at', to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
                   ORDER BY s.created_at ASC, s.id ASC)
            FROM shipping.shipments s
            JOIN fulfillments.shipments fs ON fs.shipment_id = s.id
            JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
           WHERE f.order_id = o.id),
         '[]'::jsonb) AS shipments,
       (SELECT to_jsonb(p)
               || jsonb_build_object(
                    'requested_at', to_char(p.requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
          FROM shipping.pickups p
         WHERE p.shipment_id = (SELECT fs.shipment_id
                                  FROM fulfillments.fulfillments f
                                  JOIN fulfillments.shipments fs ON fs.fulfillment_id = f.id
                                 WHERE f.order_id = o.id
                                 ORDER BY f.id ASC, fs.id ASC
                                 LIMIT 1)
         ORDER BY p.requested_at DESC, p.id ASC
         LIMIT 1) AS pickup,
       (SELECT jsonb_build_object(
                 'id', d.id,
                 'user_id', d.user_id,
                 'order_id', t.order_id,
                 'method', m.type,
                 'account_holder_name', d.account_holder,
                 'bank_name', d.bank_name,
                 'account_type', d.account_type,
                 'account_last4', d.last_four,
                 'email_to', d.email_to,
                 'cost', t.payout_fee)
               -- A payout to a linked account (ruling 160) has no routing
               -- number at all, so the wire carries no routing field for it.
               || CASE WHEN d.routing_last_four IS NULL THEN '{}'::jsonb
                       ELSE jsonb_build_object('routing_last4', d.routing_last_four) END
          FROM orders.transactions t
          JOIN payments.details d ON d.id = t.payout_details_id
          LEFT JOIN payments.methods m ON m.id = d.method_id
         WHERE t.order_id = o.id) AS payout,
       (SELECT jsonb_build_object(
                 'id', u.id, 'name', u.name, 'email', u.email,
                 'orders_to_date',
                   (SELECT count(*) FROM orders.orders prior
                     WHERE prior.user_id = u.id))
          FROM auth.users u
         WHERE u.id = o.user_id) AS "user",
       -- The header's PO-2481 / SO-2481. The prefix is a label, and deciding it
       -- in the browser is deciding it in three browsers (ruling 83). Shared
       -- with list.sql via order_reference.sql so the two cannot drift.
       /*__order_reference__*/ AS reference,
       /*__order_state__*/ AS state,
       /*__order_adopt_facts__*/ AS adopt,
       /*__order_case_facts__*/ AS cases,
       /*__order_payout_methods__*/ AS payout_methods,
       to_char((/*__order_completed_at__*/) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS completed_at,
       -- Whether this order's payout has already been credited to the
       -- customer's balance. The add_funds action turns itself off from it, and
       -- the endpoint refuses on it (MP F4).
       EXISTS (SELECT 1 FROM payments.ledger l
                WHERE l.order_id = o.id AND l.type = 'Credit') AS credited,
       /*__order_payment_facts__*/ AS payment
  FROM orders.orders o
 WHERE o.id = $1
