-- "Own domains": an account's claim to use email on a domain registered at another registrar.
-- Each claim has its own token, published by the owner as TXT _zoiko-verify.<domain>, so a claim
-- proves control by that account only. Unverified claims never block other accounts: the first
-- to prove control gets the domain and the others are closed.
CREATE TABLE IF NOT EXISTS mail_domain_claims (
  claim_id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              TEXT NOT NULL,
  requested_by           TEXT,
  domain_name            TEXT NOT NULL,
  token                  TEXT NOT NULL,
  status                 TEXT NOT NULL DEFAULT 'PENDING'
                         CHECK (status IN ('PENDING', 'VERIFIED', 'CONFLICT', 'CANCELED', 'EXPIRED')),
  mail_domain_id         UUID REFERENCES mail_domains (mail_domain_id) ON DELETE SET NULL,
  last_checked_at        TIMESTAMPTZ,
  verified_at            TIMESTAMPTZ,
  -- Re-checked daily after verification: false when the TXT record has been removed.
  ownership_ok           BOOLEAN,
  ownership_checked_at   TIMESTAMPTZ,
  closed_reason          TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_domain_claims_open_idx
  ON mail_domain_claims (tenant_id, domain_name) WHERE status IN ('PENDING', 'VERIFIED', 'CONFLICT');
CREATE UNIQUE INDEX IF NOT EXISTS mail_domain_claims_token_idx ON mail_domain_claims (token);
CREATE INDEX IF NOT EXISTS mail_domain_claims_domain_idx ON mail_domain_claims (domain_name);
CREATE INDEX IF NOT EXISTS mail_domain_claims_tenant_idx ON mail_domain_claims (tenant_id);
