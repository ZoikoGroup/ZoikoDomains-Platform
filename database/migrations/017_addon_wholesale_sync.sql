-- Add-on wholesale cost can come from the registrar's live price list instead of being typed in.
-- REGISTRAR rows: wholesale_minor is the last price fetched from the registrar (synced_at says when);
-- admins control only commission / minimum margin / rounding / availability on top of it.
ALTER TABLE addon_pricing_rules
  ADD COLUMN IF NOT EXISTS wholesale_source text NOT NULL DEFAULT 'MANUAL'
    CHECK (wholesale_source IN ('MANUAL', 'REGISTRAR')),
  ADD COLUMN IF NOT EXISTS wholesale_synced_at timestamptz;

UPDATE addon_pricing_rules
SET wholesale_source = 'REGISTRAR', wholesale_synced_at = NULL
WHERE category = 'SSL';
