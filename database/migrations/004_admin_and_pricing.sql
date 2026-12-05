-- Zoiko Domains: Admin RBAC, dynamic per-TLD pricing rules, wholesale/retail tracking & audit log.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin'));

CREATE TABLE IF NOT EXISTS tld_pricing_rules (
  tld              TEXT PRIMARY KEY,
  commission_bps   INTEGER NOT NULL DEFAULT 3000 CHECK (commission_bps BETWEEN 0 AND 50000),
  min_margin_minor BIGINT NOT NULL DEFAULT 0 CHECK (min_margin_minor >= 0),
  rounding_mode    TEXT NOT NULL DEFAULT 'EXACT' CHECK (rounding_mode IN ('EXACT', 'CEIL_99')),
  active           BOOLEAN NOT NULL DEFAULT true,
  updated_by       UUID REFERENCES users (user_id),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO tld_pricing_rules (tld, commission_bps, min_margin_minor, rounding_mode)
VALUES ('*', 3000, 0, 'EXACT')
ON CONFLICT (tld) DO NOTHING;

ALTER TABLE quotes
  ADD COLUMN IF NOT EXISTS wholesale_unit_minor BIGINT,
  ADD COLUMN IF NOT EXISTS commission_bps INTEGER;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS wholesale_total_minor BIGINT,
  ADD COLUMN IF NOT EXISTS commission_bps INTEGER;

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  audit_id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID NOT NULL REFERENCES users (user_id),
  actor_email   TEXT NOT NULL,
  action        TEXT NOT NULL,
  target        TEXT NOT NULL,
  detail        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_audit_created ON admin_audit_logs (created_at DESC);
