-- Clears the share of a listed import: an import of the order, not replaced by a
-- newer one of its kind.
UPDATE media.pdfs p
   SET shared_at = NULL,
       shared_by_id = NULL
 WHERE p.id = $1 AND p.order_id = $2 AND p.imported AND p.shared_at IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM media.pdfs n
                    WHERE n.order_id = p.order_id AND n.imported AND n.kind = p.kind
                      AND (n.created_at > p.created_at
                           OR (n.created_at = p.created_at AND n.id < p.id)))
