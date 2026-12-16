-- A CANCELLED LABEL STAYS ON RECORD (ruling 186).
--
-- A parcel can travel on a cancelled label, so its number is kept and staff
-- can track it. Retiring a label moves the shipment's number, file, type and
-- service onto a shipping.cancelled_labels row, with its reason (cancelled,
-- relabelled or edited), and leaves the shipment with no live label.
--
-- cancelled_at and cancelled_by_id are stamped by the database:
-- cancelled_by_id is spots.actor_now(), the transaction's actor when it names
-- a user. The audit columns and the audit_stamp trigger are as on
-- shipping.claims. A shipment that holds a cancelled label is not deleted
-- (ON DELETE RESTRICT).
--
-- shipping.tracking gains cancelled_label_id: empty for a scan of the live
-- label, set for a scan of that cancelled label.
--
-- Additive: one table, one column, their keys and indexes. No row of an
-- existing table is written. `exchange` is neither read nor written.

CREATE TABLE IF NOT EXISTS shipping.cancelled_labels (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  shipment_id uuid NOT NULL,
  tracking_number text NOT NULL,
  label bytea,
  label_type text,
  carrier_service_id uuid,
  reason text NOT NULL,
  cancelled_at timestamp with time zone DEFAULT now() NOT NULL,
  cancelled_by_id uuid DEFAULT spots.actor_now(),
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  created_by_id uuid,
  updated_by_id uuid,
  CONSTRAINT cancelled_labels_pkey PRIMARY KEY (id),
  CONSTRAINT cancelled_labels_reason_check
    CHECK (reason IN ('cancelled', 'relabelled', 'edited')),
  CONSTRAINT cancelled_labels_shipment_id_fkey FOREIGN KEY (shipment_id)
    REFERENCES shipping.shipments(id) ON DELETE RESTRICT,
  CONSTRAINT cancelled_labels_carrier_service_id_fkey FOREIGN KEY (carrier_service_id)
    REFERENCES shipping.services(id),
  CONSTRAINT cancelled_labels_cancelled_by_id_fkey FOREIGN KEY (cancelled_by_id)
    REFERENCES auth.users(id),
  CONSTRAINT cancelled_labels_created_by_id_fkey FOREIGN KEY (created_by_id)
    REFERENCES auth.users(id),
  CONSTRAINT cancelled_labels_updated_by_id_fkey FOREIGN KEY (updated_by_id)
    REFERENCES auth.users(id)
);

ALTER TABLE shipping.tracking ADD COLUMN IF NOT EXISTS cancelled_label_id uuid;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'tracking_cancelled_label_id_fkey' AND conrelid = 'shipping.tracking'::regclass
  ) THEN
    ALTER TABLE shipping.tracking ADD CONSTRAINT tracking_cancelled_label_id_fkey
      FOREIGN KEY (cancelled_label_id) REFERENCES shipping.cancelled_labels (id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS cancelled_labels_shipment
  ON shipping.cancelled_labels (shipment_id, cancelled_at);
CREATE INDEX IF NOT EXISTS tracking_cancelled_label
  ON shipping.tracking (cancelled_label_id);

CREATE OR REPLACE TRIGGER audit_stamp BEFORE INSERT OR UPDATE ON shipping.cancelled_labels
  FOR EACH ROW EXECUTE FUNCTION public.audit_stamp();
