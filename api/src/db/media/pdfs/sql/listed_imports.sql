-- The newest import of each kind of an order, in kind order, as list rows; $2 is
-- the caller's staff flag, and a caller that is not staff gets the shared ones.
SELECT p.id AS pdf_id, p.kind, p.size_bytes,
       to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
       p.created_by_id,
       to_char(p.shared_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS shared_at,
       p.shared_by_id,
       true AS available,
       true AS imported
  FROM (SELECT DISTINCT ON (kind) id, kind, size_bytes, created_at, created_by_id,
               shared_at, shared_by_id
          FROM media.pdfs
         WHERE order_id = $1 AND imported
         ORDER BY kind, created_at DESC, id) p
 WHERE $2::boolean OR p.shared_at IS NOT NULL
 ORDER BY p.kind
