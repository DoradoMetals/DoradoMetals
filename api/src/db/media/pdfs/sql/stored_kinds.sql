-- Which document kinds this order actually HAS a file for, newest per kind. An
-- order's kind row reads the documents the API generated (imported = false); an
-- import is listed beside it by listed_imports.sql. A refiner order's files are
-- all uploads, so its kind row reads every row it has. The row carries the
-- stored file's size, time and creator so the card can draw
-- `PDF · 31 KB · Sep 1, 2026`.
SELECT DISTINCT ON (kind) kind, id, size_bytes,
       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
       created_by_id
  FROM media.pdfs
 WHERE ($1::uuid IS NOT NULL AND order_id = $1::uuid AND NOT imported)
    OR ($2::uuid IS NOT NULL AND refining_order_id = $2::uuid)
 ORDER BY kind, media.pdfs.created_at DESC
