-- Stamps the share of a listed import: an import of the order, not replaced by a
-- newer one of its kind. The sharer is app.actor_id when it names a user.
UPDATE media.pdfs p
   SET shared_at = now(),
       shared_by_id = (SELECT u.id FROM auth.users u
                        WHERE u.id::text = nullif(current_setting('app.actor_id', true), ''))
 WHERE p.id = $1 AND p.order_id = $2 AND p.imported AND p.shared_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM media.pdfs n
                    WHERE n.order_id = p.order_id AND n.imported AND n.kind = p.kind
                      AND (n.created_at > p.created_at
                           OR (n.created_at = p.created_at AND n.id < p.id)))
