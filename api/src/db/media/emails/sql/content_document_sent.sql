-- Document sent (Figma 214:904). One mailer for every document an admin sends
-- from an order. $1 is the order, $2 the document's name and $3 its size in
-- bytes: the document itself travels as an attachment, so the read describes it
-- rather than pointing at a media.pdfs row that a test run never writes.
SELECT jsonb_build_object(
         'order_id', o.id,
         'user_id', u.id,
         'email', u.email,
         'name', u.name,
         'order_reference', /*__order_reference__*/,
         'direction', o.direction::text,
         'document_label', $2::text,
         'rows', jsonb_build_array(
                   jsonb_build_object('label', 'Document', 'value', $2::text),
                   jsonb_build_object(
                     'label', 'Format',
                     'value', 'PDF'
                       || COALESCE(' - ' || to_char(ceil($3::bigint / 1024.0),
                                                    'FM999,999,990') || ' KB', '')),
                   jsonb_build_object(
                     'label', 'Sent',
                     'value', '-',
                     'at', now(),
                     'shape', 'zoned'))
       ) AS content
  FROM orders.orders o
  JOIN auth.users u ON u.id = o.user_id
 WHERE o.id = $1
