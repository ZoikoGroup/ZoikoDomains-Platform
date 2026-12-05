-- Zoiko Domains: White-labeled DNS, Nameservers, Ownership, Privacy, Lock, Child NS,
-- Redirects, DNSSEC, DNS History, Subdomains, SSL & Immutable Domain Activity Logs.

ALTER TABLE domains
  ADD COLUMN IF NOT EXISTS nameservers JSONB NOT NULL DEFAULT '["ns1.zoikodomains.com","ns2.zoikodomains.com"]'::jsonb,
  ADD COLUMN IF NOT EXISTS contacts JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS dnssec_ds_records JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS dns_records (
  record_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id   UUID NOT NULL REFERENCES domains (domain_id) ON DELETE CASCADE,
  tenant_id   TEXT NOT NULL,
  record_type TEXT NOT NULL CHECK (record_type IN ('A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'CAA', 'NS')),
  name        TEXT NOT NULL,
  value       TEXT NOT NULL,
  ttl         INTEGER NOT NULL DEFAULT 3600 CHECK (ttl BETWEEN 60 AND 86400),
  priority    INTEGER CHECK (priority IS NULL OR (priority BETWEEN 0 AND 65535)),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS dns_records_domain_idx ON dns_records (domain_id, record_type, name);

CREATE TABLE IF NOT EXISTS child_nameservers (
  child_ns_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id    UUID NOT NULL REFERENCES domains (domain_id) ON DELETE CASCADE,
  tenant_id    TEXT NOT NULL,
  hostname     TEXT NOT NULL,
  ip_addresses JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (domain_id, hostname)
);

CREATE TABLE IF NOT EXISTS domain_redirects (
  redirect_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id     UUID NOT NULL REFERENCES domains (domain_id) ON DELETE CASCADE,
  tenant_id     TEXT NOT NULL,
  source_host   TEXT NOT NULL,
  target_url    TEXT NOT NULL,
  redirect_type INTEGER NOT NULL DEFAULT 301 CHECK (redirect_type IN (301, 302)),
  forward_path  BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (domain_id, source_host)
);

CREATE TABLE IF NOT EXISTS domain_ssl_certs (
  ssl_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id         UUID NOT NULL REFERENCES domains (domain_id) ON DELETE CASCADE,
  tenant_id         TEXT NOT NULL,
  common_name       TEXT NOT NULL,
  product_name      TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('PENDING_VALIDATION', 'ACTIVE', 'EXPIRED', 'REVOKED')),
  validation_method TEXT NOT NULL DEFAULT 'DNS',
  external_ref      TEXT,
  issued_at         TIMESTAMPTZ,
  expires_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS domain_ssl_domain_idx ON domain_ssl_certs (domain_id, created_at DESC);

CREATE TABLE IF NOT EXISTS dns_history (
  history_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id     UUID NOT NULL REFERENCES domains (domain_id) ON DELETE CASCADE,
  tenant_id     TEXT NOT NULL,
  actor_user_id UUID,
  actor_email   TEXT NOT NULL,
  change_type   TEXT NOT NULL,
  summary       TEXT NOT NULL,
  snapshot      JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS dns_history_domain_idx ON dns_history (domain_id, created_at DESC);

CREATE TABLE IF NOT EXISTS domain_activity_logs (
  log_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id     UUID NOT NULL REFERENCES domains (domain_id) ON DELETE CASCADE,
  tenant_id     TEXT NOT NULL,
  actor_user_id UUID,
  actor_email   TEXT NOT NULL,
  category      TEXT NOT NULL,
  action        TEXT NOT NULL,
  summary       TEXT NOT NULL,
  detail        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS domain_activity_logs_domain_idx ON domain_activity_logs (domain_id, created_at DESC);
CREATE INDEX IF NOT EXISTS domain_activity_logs_tenant_idx ON domain_activity_logs (tenant_id, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_domain_activity_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'domain_activity_logs is append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS domain_activity_logs_immutable ON domain_activity_logs;
CREATE TRIGGER domain_activity_logs_immutable
BEFORE UPDATE OR DELETE ON domain_activity_logs
FOR EACH ROW EXECUTE FUNCTION prevent_domain_activity_log_mutation();
