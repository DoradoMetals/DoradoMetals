-- AN IMPORT IS INTERNAL UNTIL STAFF SHARE IT (ruling 185).
--
-- A staff upload is an import: a media.pdfs row with imported = true. It is
-- internal until staff share it, one document at a time; the customer's own
-- invoice is the generated one. A rendered document stays imported = false.
--
-- media.pdfs gains `imported` (NOT NULL, default false), `shared_at` (empty
-- means internal) and `shared_by_id` (the user who shared, a foreign key on
-- auth.users). Two checks: only an order's import can be shared, and a sharer
-- needs a share time. A row that exists before this migration keeps
-- imported = false.
--
-- Additive: three columns, one foreign key, two checks. No row is written.
-- `exchange` is neither read nor written.

ALTER TABLE media.pdfs ADD COLUMN IF NOT EXISTS imported boolean DEFAULT false NOT NULL;
ALTER TABLE media.pdfs ADD COLUMN IF NOT EXISTS shared_at timestamp with time zone;
ALTER TABLE media.pdfs ADD COLUMN IF NOT EXISTS shared_by_id uuid;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'pdfs_shared_by_id_fkey' AND conrelid = 'media.pdfs'::regclass
  ) THEN
    ALTER TABLE media.pdfs ADD CONSTRAINT pdfs_shared_by_id_fkey
      FOREIGN KEY (shared_by_id) REFERENCES auth.users (id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'only_an_order_import_is_shared' AND conrelid = 'media.pdfs'::regclass
  ) THEN
    ALTER TABLE media.pdfs ADD CONSTRAINT only_an_order_import_is_shared
      CHECK (shared_at IS NULL OR (imported AND order_id IS NOT NULL));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'a_sharer_needs_a_share_time' AND conrelid = 'media.pdfs'::regclass
  ) THEN
    ALTER TABLE media.pdfs ADD CONSTRAINT a_sharer_needs_a_share_time
      CHECK (shared_by_id IS NULL OR shared_at IS NOT NULL);
  END IF;
END $$;
