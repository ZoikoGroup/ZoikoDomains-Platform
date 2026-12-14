-- Invoices for Zoiko Mail charges. An invoice belongs to exactly one domain order OR one mail
-- charge; both share the same gap-free INV-/CN- numbering.
ALTER TABLE invoices ALTER COLUMN order_id DROP NOT NULL;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS mail_charge_id uuid REFERENCES mail_charges (charge_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_one_source_chk') THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_one_source_chk
      CHECK ((order_id IS NOT NULL) <> (mail_charge_id IS NOT NULL));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS invoices_mail_charge_kind_idx
  ON invoices (mail_charge_id, kind) WHERE mail_charge_id IS NOT NULL;
