-- A LOT IS FOUND BY ITS IMAGE.
--
-- Deciding whether a caller may read an image asks which lot holds it
-- (inventory.lots.image_id), and deleting an image row runs the foreign key's
-- ON DELETE SET NULL over the same column. With no index on it, each of those
-- walks the whole lots table. The index makes both a lookup.
--
-- One index, pure DDL; no row is read or written. `exchange` is untouched.

CREATE INDEX IF NOT EXISTS lots_image ON inventory.lots USING btree (image_id);
