-- Zoiko Domains: optional add-on services (SSL certificates, WHOIS privacy) sold with a domain
-- or later from the dashboard, with admin-controlled commission.

CREATE TABLE IF NOT EXISTS addon_pricing_rules (
  addon_key        TEXT PRIMARY KEY CHECK (addon_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  display_name     TEXT NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  category         TEXT NOT NULL CHECK (category IN ('SSL', 'PRIVACY')),
  wholesale_minor  BIGINT NOT NULL CHECK (wholesale_minor >= 0),
  commission_bps   INTEGER NOT NULL DEFAULT 3000 CHECK (commission_bps BETWEEN 0 AND 50000),
  min_margin_minor BIGINT NOT NULL DEFAULT 0 CHECK (min_margin_minor >= 0),
  rounding_mode    TEXT NOT NULL DEFAULT 'EXACT' CHECK (rounding_mode IN ('EXACT', 'CEIL_99')),
  currency         CHAR(3) NOT NULL DEFAULT 'USD',
  active           BOOLEAN NOT NULL DEFAULT true,
  updated_by       UUID REFERENCES users (user_id),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Defaults. Wholesale figures are the sandbox reference cost for 1 year and are editable by admins.
INSERT INTO addon_pricing_rules (addon_key, display_name, description, category, wholesale_minor, commission_bps, min_margin_minor, rounding_mode)
VALUES
  ('ssl_essential', 'Zoiko Essential DV SSL', 'Domain-validated certificate for the domain and www, valid 1 year.', 'SSL', 1500, 6000, 500, 'CEIL_99'),
  ('ssl_wildcard', 'Zoiko Wildcard DV SSL', 'Domain-validated certificate covering every subdomain (*.domain), valid 1 year.', 'SSL', 7500, 4000, 1500, 'CEIL_99'),
  ('whois_privacy', 'WHOIS Privacy Protection', 'Hides your personal contact details from the public WHOIS directory. Included free.', 'PRIVACY', 0, 0, 0, 'EXACT')
ON CONFLICT (addon_key) DO NOTHING;

-- Quotes carry the priced add-on lines so the authorized payment total cannot be altered client-side.
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS addons JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS addons_total_minor BIGINT NOT NULL DEFAULT 0 CHECK (addons_total_minor >= 0);
ALTER TABLE quotes DROP CONSTRAINT IF EXISTS quotes_operation_check;
ALTER TABLE quotes ADD CONSTRAINT quotes_operation_check CHECK (operation IN ('REGISTER', 'RENEW', 'ADDON'));

ALTER TABLE orders ADD COLUMN IF NOT EXISTS addons_total_minor BIGINT NOT NULL DEFAULT 0 CHECK (addons_total_minor >= 0);

CREATE TABLE IF NOT EXISTS order_addons (
  order_addon_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        UUID NOT NULL REFERENCES orders (order_id) ON DELETE CASCADE,
  tenant_id       TEXT NOT NULL,
  domain_id       UUID REFERENCES domains (domain_id) ON DELETE SET NULL,
  domain_alabel   TEXT NOT NULL,
  addon_key       TEXT NOT NULL REFERENCES addon_pricing_rules (addon_key),
  display_name    TEXT NOT NULL,
  category        TEXT NOT NULL CHECK (category IN ('SSL', 'PRIVACY')),
  status          TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN (
                    'PENDING', 'PENDING_VALIDATION', 'ACTIVE', 'FAILED', 'CANCELED')),
  wholesale_minor BIGINT NOT NULL CHECK (wholesale_minor >= 0),
  retail_minor    BIGINT NOT NULL CHECK (retail_minor >= 0),
  currency        CHAR(3) NOT NULL,
  ssl_id          UUID REFERENCES domain_ssl_certs (ssl_id) ON DELETE SET NULL,
  external_ref    TEXT,
  failure_reason  TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id, addon_key)
);

CREATE INDEX IF NOT EXISTS order_addons_domain ON order_addons (tenant_id, domain_id, created_at DESC);
CREATE INDEX IF NOT EXISTS order_addons_order ON order_addons (order_id);
