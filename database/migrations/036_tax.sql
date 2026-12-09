-- Tax (VAT / GST / sales tax) via Stripe Tax. Prices stay tax-exclusive; tax is added on top.

-- Business customers' VAT/GST/tax ID (normalized), sent to Stripe Tax for B2B rules
-- (e.g. EU/UK reverse charge) and printed on invoices.
ALTER TABLE users ADD COLUMN IF NOT EXISTS tax_id text;

-- Orders keep the tax charged on top of total_minor, plus the breakdown shown on invoices.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tax_minor integer NOT NULL DEFAULT 0 CHECK (tax_minor >= 0);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tax jsonb;

-- One tax calculation per card authorization. Orders read their share from here so the
-- amount verified, captured and refunded is always the amount the customer was shown.
CREATE TABLE IF NOT EXISTS payment_taxes (
  payment_intent_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  calculation_id text,
  currency char(3) NOT NULL,
  subtotal_minor integer NOT NULL,
  tax_minor integer NOT NULL,
  -- { "<quoteId>": { "netMinor": 1000, "taxMinor": 200 } }
  per_quote jsonb NOT NULL,
  summary jsonb NOT NULL,
  -- Stripe Tax transaction recorded at capture (for filing/reports).
  transaction_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_taxes_tenant_idx ON payment_taxes (tenant_id);
