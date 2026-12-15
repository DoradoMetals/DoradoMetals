-- Appointment tomorrow (Figma 211:790). The reminder the daily job sends. Same
-- booking, one row different: the third line tells the customer what to bring
-- rather than who they are seeing.
WITH ord AS (
  SELECT o.id, /*__order_reference__*/ AS reference, o.direction, o.user_id
    FROM orders.orders o
   WHERE o.id = $1
),
booking AS (
  SELECT d.start_time,
         l.name AS office,
         a.line_1
    FROM ord
    JOIN fulfillments.fulfillments f ON f.order_id = ord.id
    JOIN fulfillments.directs d ON d.fulfillment_id = f.id
    LEFT JOIN places.locations l ON l.id = d.location_id
    LEFT JOIN places.addresses a ON a.id = l.address_id
   WHERE d.is_appointment
   ORDER BY d.id ASC
   LIMIT 1
)
SELECT jsonb_build_object(
         'order_id', ord.id,
         'user_id', u.id,
         'email', u.email,
         'name', u.name,
         'order_reference', ord.reference,
         'direction', ord.direction::text,
         'starts_at', to_char(booking.start_time AT TIME ZONE 'UTC',
                              'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
         'venue', COALESCE(booking.office || ', ' || booking.line_1, booking.line_1, booking.office),
         'rows', jsonb_build_array(
                   jsonb_build_object(
                     'label', 'When',
                     'value', 'To be confirmed',
                     'at', booking.start_time,
                     'shape', 'datetime'),
                   jsonb_build_object(
                     'label', 'Office',
                     'value', COALESCE(booking.office || ' - ' || booking.line_1,
                                       booking.office, booking.line_1, 'Dorado Metals Exchange')),
                   jsonb_build_object('label', 'Bring',
                                      'value', 'Your items and a photo ID'))
       ) AS content
  FROM ord
  JOIN auth.users u ON u.id = ord.user_id
  JOIN booking ON TRUE
