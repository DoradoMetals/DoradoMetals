-- Who the parent of a row reached through a subject is assigned to (ruling
-- 155: child rows follow the parent). $1 is the child kind, $2 its key as
-- text, $3 the same key as a uuid when it is one (NULL when it is not): an id
-- is compared as a uuid, never as text, so the case it was written in does not
-- matter. Only a phone number and a provider reference are compared as text.
-- The child kinds:
--   note           crm.notes id                 its customer, lead, order or
--                                               refiner order (migration 307)
--   sms, call      crm.sms_messages / crm.calls its customer, else the lead on
--                                               the same last ten digits
--   phone          a phone number               the customer with it, else the lead
--   lot            orders.lots id (the link)    its order
--   inventory_lot  inventory.lots id            the order it came in on, else the
--                                               refiner order holding it
--   payout, charge payments.transfers id        its order or refiner order
--   detail         payments.details id          its customer
--   bank_link      payments.bank_links id       its customer
--   inbound        payments.inbound_transactions id  its matched order; an
--                                               unmatched one has no parent (no row)
--   dispute        orders.purity_disputes id    its order
--   shipment       shipping.shipments id        the order or refiner order its
--                                               fulfillment serves, else its customer
--   claim          shipping.claims id           its shipment's parent
--   refining_lot   refining.lots id             its refiner order
--   spot_lock      orders.spot_locks id         its order
--   pickup         shipping.pickups id          its shipment's parent
--   payment_intent a provider reference         its intent's order, else its customer;
--                  (attempts.provider_ref) or   a reference we do not hold is nobody's
--                  payments.intents id          (a row with NULL), never a pass
--   fulfillment    fulfillments.fulfillments id its order or refiner order, or
--                                               for a draft, its checkout's customer
--   checkout       checkout.checkouts id        its customer
-- No row: no such child (or a child with no parent at all, as above). A row
-- with a NULL assigned_to_id: nobody's - an unknown number, an unassigned
-- parent - which an employee may not reach.
WITH ship AS (
  SELECT s.id, s.user_id, f.order_id, f.refining_order_id
    FROM shipping.shipments s
    LEFT JOIN fulfillments.shipments fs ON fs.shipment_id = s.id
    LEFT JOIN fulfillments.fulfillments f ON f.id = fs.fulfillment_id
),
child AS (
  SELECT n.user_id, n.lead_id, n.order_id, n.refining_order_id, NULL::text AS phone
    FROM crm.notes n
   WHERE $1::text = 'note' AND n.id = $3::uuid
  UNION ALL
  SELECT m.user_id, NULL, NULL, NULL,
         CASE WHEN m.direction = 'inbound' THEN m.from_number ELSE m.to_number END
    FROM crm.sms_messages m
   WHERE $1::text = 'sms' AND m.id = $3::uuid
  UNION ALL
  SELECT c.user_id, NULL, NULL, NULL,
         CASE WHEN c.direction = 'inbound' THEN c.from_number ELSE c.to_number END
    FROM crm.calls c
   WHERE $1::text = 'call' AND c.id = $3::uuid
  UNION ALL
  SELECT (SELECT u.id FROM auth.users u
           WHERE right(regexp_replace(coalesce(u.phone_number, ''), '\D', '', 'g'), 10)
               = right(regexp_replace($2::text, '\D', '', 'g'), 10)
           ORDER BY u."createdAt" DESC LIMIT 1),
         NULL, NULL, NULL, $2::text
   WHERE $1::text = 'phone'
  UNION ALL
  SELECT NULL, NULL, ol.order_id, NULL, NULL
    FROM orders.lots ol
   WHERE $1::text = 'lot' AND ol.id = $3::uuid
  UNION ALL
  SELECT NULL, NULL,
         (SELECT ol.order_id FROM orders.lots ol WHERE ol.lot_id = li.id LIMIT 1),
         (SELECT rl.refining_order_id FROM refining.lots rl WHERE rl.lot_id = li.id
           ORDER BY rl.released_at NULLS FIRST LIMIT 1),
         NULL
    FROM inventory.lots li
   WHERE $1::text = 'inventory_lot' AND li.id = $3::uuid
  UNION ALL
  SELECT NULL, NULL, t.order_id, t.refining_order_id, NULL
    FROM payments.transfers t
   WHERE $1::text IN ('payout', 'charge') AND t.id = $3::uuid
  UNION ALL
  SELECT d.user_id, NULL, NULL, NULL, NULL
    FROM payments.details d
   WHERE $1::text = 'detail' AND d.id = $3::uuid
  UNION ALL
  SELECT bl.user_id, NULL, NULL, NULL, NULL
    FROM payments.bank_links bl
   WHERE $1::text = 'bank_link' AND bl.id = $3::uuid
  UNION ALL
  SELECT NULL, NULL, i.order_id, NULL, NULL
    FROM payments.inbound_transactions i
   WHERE $1::text = 'inbound' AND i.id = $3::uuid AND i.order_id IS NOT NULL
  UNION ALL
  SELECT NULL, NULL, pd.order_id, NULL, NULL
    FROM orders.purity_disputes pd
   WHERE $1::text = 'dispute' AND pd.id = $3::uuid
  UNION ALL
  SELECT CASE WHEN sh.order_id IS NULL AND sh.refining_order_id IS NULL THEN sh.user_id END,
         NULL, sh.order_id, sh.refining_order_id, NULL
    FROM ship sh
   WHERE $1::text = 'shipment' AND sh.id = $3::uuid
  UNION ALL
  SELECT CASE WHEN sh.order_id IS NULL AND sh.refining_order_id IS NULL THEN sh.user_id END,
         NULL, sh.order_id, sh.refining_order_id, NULL
    FROM shipping.claims cl
    JOIN ship sh ON sh.id = cl.shipment_id
   WHERE $1::text = 'claim' AND cl.id = $3::uuid
  UNION ALL
  SELECT CASE WHEN sh.order_id IS NULL AND sh.refining_order_id IS NULL THEN sh.user_id END,
         NULL, sh.order_id, sh.refining_order_id, NULL
    FROM shipping.pickups pk
    JOIN ship sh ON sh.id = pk.shipment_id
   WHERE $1::text = 'pickup' AND pk.id = $3::uuid
  UNION ALL
  SELECT CASE WHEN pi.order_id IS NULL THEN pi.user_id END, NULL, pi.order_id, NULL, NULL
    FROM (SELECT 1) one
    LEFT JOIN LATERAL (
      SELECT i.order_id, i.user_id
        FROM payments.intents i
       WHERE i.id = $3::uuid
          OR i.id IN (SELECT a.intent_id FROM payments.attempts a WHERE a.provider_ref = $2::text)
       LIMIT 1
    ) pi ON true
   WHERE $1::text = 'payment_intent'
  UNION ALL
  SELECT NULL, NULL, NULL, rl.refining_order_id, NULL
    FROM refining.lots rl
   WHERE $1::text = 'refining_lot' AND rl.id = $3::uuid
  UNION ALL
  SELECT NULL, NULL, sl.order_id, NULL, NULL
    FROM orders.spot_locks sl
   WHERE $1::text = 'spot_lock' AND sl.id = $3::uuid
  UNION ALL
  SELECT CASE WHEN f.order_id IS NULL AND f.refining_order_id IS NULL
              THEN (SELECT ck.user_id FROM checkout.checkouts ck
                     WHERE ck.fulfillment_id = f.id LIMIT 1) END,
         NULL, f.order_id, f.refining_order_id, NULL
    FROM fulfillments.fulfillments f
   WHERE $1::text = 'fulfillment' AND f.id = $3::uuid
  UNION ALL
  SELECT ck.user_id, NULL, NULL, NULL, NULL
    FROM checkout.checkouts ck
   WHERE $1::text = 'checkout' AND ck.id = $3::uuid
)
SELECT coalesce(u.assigned_to_id, l.assigned_to_id, o.assigned_to_id, ro.assigned_to_id,
                pl.assigned_to_id) AS assigned_to_id
  FROM child ch
  LEFT JOIN auth.users u ON u.id = ch.user_id
  LEFT JOIN leads.leads l ON l.id = ch.lead_id
  LEFT JOIN orders.orders o ON o.id = ch.order_id
  LEFT JOIN refining.orders ro ON ro.id = ch.refining_order_id
  LEFT JOIN LATERAL (
    SELECT ll.assigned_to_id FROM leads.leads ll
     WHERE ch.user_id IS NULL AND ch.lead_id IS NULL AND ch.phone IS NOT NULL
       AND right(regexp_replace(coalesce(ll.phone, ''), '\D', '', 'g'), 10)
         = right(regexp_replace(ch.phone, '\D', '', 'g'), 10)
     ORDER BY ll.created_at DESC
     LIMIT 1
  ) pl ON true
 LIMIT 1
