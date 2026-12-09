-- Numbered tax invoices and credit notes. Numbers are gap-free per year and kind
-- (INV-2026-000001, CN-2026-000001): a counter row is locked while the number is taken.
CREATE TABLE IF NOT EXISTS invoice_counters (
  kind text NOT NULL,
  year integer NOT NULL,
  last_number integer NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, year)
);

CREATE TABLE IF NOT EXISTS invoices (
  invoice_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  order_id uuid NOT NULL REFERENCES orders (order_id),
  kind text NOT NULL CHECK (kind IN ('INVOICE', 'CREDIT_NOTE')),
  number text NOT NULL UNIQUE,
  issued_at timestamptz NOT NULL DEFAULT now(),
  currency char(3) NOT NULL,
  subtotal_minor integer NOT NULL,
  tax_minor integer NOT NULL,
  total_minor integer NOT NULL,
  -- Seller, buyer, lines and tax exactly as issued (invoices must not change later).
  snapshot jsonb NOT NULL,
  UNIQUE (order_id, kind)
);
CREATE INDEX IF NOT EXISTS invoices_tenant_idx ON invoices (tenant_id, issued_at DESC);
