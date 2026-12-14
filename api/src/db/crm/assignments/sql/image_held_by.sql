-- Whether a stored image is within an employee's reach (ruling 155). $1 is the
-- image, $2 the employee. No row means no such image (the handler's own 404);
-- a row says whether it is theirs: their own upload, or an image that hangs off
-- a subject assigned to them. `holders` is the assignee of every subject the
-- image hangs off:
--   a lot (inventory.lot_images, or the lot's own image_id)  its order, or its refiner order
--   an estimate item                                         its lead
--   a text message                                           its customer, else the lead on
--                                                            the same last ten digits
-- An upload nothing has linked yet is reached by whoever uploaded it, and by no
-- one else but an owner.
WITH image AS (
  SELECT i.id, i.user_id FROM media.images i WHERE i.id = $1::uuid
),
lots_of AS (
  SELECT li.lot_id FROM inventory.lot_images li JOIN image i ON i.id = li.image_id
  UNION
  SELECT l.id FROM inventory.lots l JOIN image i ON i.id = l.image_id
),
holders AS (
  SELECT o.assigned_to_id
    FROM lots_of lo
    JOIN orders.lots ol ON ol.lot_id = lo.lot_id
    JOIN orders.orders o ON o.id = ol.order_id
  UNION ALL
  SELECT ro.assigned_to_id
    FROM lots_of lo
    JOIN refining.lots rl ON rl.lot_id = lo.lot_id
    JOIN refining.orders ro ON ro.id = rl.refining_order_id
  UNION ALL
  SELECT ld.assigned_to_id
    FROM image i
    JOIN leads.estimate_item_images ei ON ei.image_id = i.id
    JOIN leads.estimate_items it ON it.id = ei.estimate_item_id
    JOIN leads.leads ld ON ld.id = it.lead_id
  UNION ALL
  SELECT coalesce(
           (SELECT u.assigned_to_id FROM auth.users u WHERE u.id = m.user_id),
           (SELECT ll.assigned_to_id FROM leads.leads ll
             WHERE m.user_id IS NULL
               AND right(regexp_replace(coalesce(ll.phone, ''), '\D', '', 'g'), 10)
                 = right(regexp_replace(
                     CASE WHEN m.direction = 'inbound' THEN m.from_number ELSE m.to_number END,
                     '\D', '', 'g'), 10)
             ORDER BY ll.created_at DESC
             LIMIT 1))
    FROM image i
    JOIN crm.sms_message_images smi ON smi.image_id = i.id
    JOIN crm.sms_messages m ON m.id = smi.message_id
)
SELECT coalesce(i.user_id = $2::uuid, false)
       OR $2::uuid IN (SELECT h.assigned_to_id FROM holders h WHERE h.assigned_to_id IS NOT NULL)
       AS held
  FROM image i
