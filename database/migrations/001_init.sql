-- Zoiko Domains: initial schema (prototype).
-- Implements the core invariants from ARCH V42-R02/R04/R05, ENG21-R01–R04 and INT21-R07/R08.

-- Registrar accounts: provider account is NOT the same as the legal sponsor (V42-R02).
CREATE TABLE registrar_accounts (
  account_id   TEXT PRIMARY KEY,
  provider_id  TEXT NOT NULL,
  sponsor_id   TEXT NOT NULL,              -- legal registrar of record, e.g. iana:625
  mode         TEXT NOT NULL CHECK (mode IN ('WHOLESALE', 'DIRECT', 'SYNTHETIC')),
  environment  TEXT NOT NULL CHECK (environment IN ('SANDBOX', 'PRODUCTION', 'TEST')),
  status       TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Managed registrations. domain_id is the permanent Zoiko lifecycle identity (V42-R04).
CREATE TABLE domains (
  domain_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        TEXT NOT NULL,
  name_alabel      TEXT NOT NULL,
  name_ulabel      TEXT NOT NULL,
  lifecycle_state  TEXT NOT NULL CHECK (lifecycle_state IN ('ACTIVE', 'EXPIRED', 'TRANSFERRED_OUT', 'RELEASED')),
  expires_at       TIMESTAMPTZ,
  resource_version INTEGER NOT NULL DEFAULT 1,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One active registration per name across all tenants; a released name can be registered again with a new id.
CREATE UNIQUE INDEX domains_one_active_name ON domains (name_alabel) WHERE lifecycle_state <> 'RELEASED';
CREATE INDEX domains_tenant ON domains (tenant_id);

-- Append-only sponsorship history with monotonic epoch (V42-R05).
CREATE TABLE sponsorship_history (
  domain_id            UUID NOT NULL REFERENCES domains (domain_id),
  epoch                INTEGER NOT NULL CHECK (epoch > 0),
  account_id           TEXT NOT NULL REFERENCES registrar_accounts (account_id),
  sponsor_id           TEXT NOT NULL,
  external_domain_ref  TEXT,
  source               TEXT NOT NULL,
  evidence_ref         TEXT,
  observed_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_at         TIMESTAMPTZ,
  PRIMARY KEY (domain_id, epoch)
);

-- Exactly one confirmed current sponsorship per domain, pointing at a history row.
CREATE TABLE current_sponsorship (
  domain_id  UUID PRIMARY KEY REFERENCES domains (domain_id),
  epoch      INTEGER NOT NULL,
  FOREIGN KEY (domain_id, epoch) REFERENCES sponsorship_history (domain_id, epoch)
);

-- Durable operations. Saved BEFORE any registrar call (INT21-R07).
CREATE TABLE operations (
  operation_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        TEXT NOT NULL,
  idempotency_key  TEXT NOT NULL,
  request_hash     TEXT NOT NULL,
  action           TEXT NOT NULL CHECK (action IN ('register')),
  name_alabel      TEXT NOT NULL,
  domain_id        UUID REFERENCES domains (domain_id),
  account_id       TEXT NOT NULL REFERENCES registrar_accounts (account_id),
  state            TEXT NOT NULL CHECK (state IN (
                     'ACCEPTED', 'QUEUED', 'SUBMITTING', 'PENDING_EXTERNAL', 'UNKNOWN_OUTCOME',
                     'CONFIRMED', 'REJECTED', 'REVIEW_REQUIRED', 'CANCELED')),
  years            INTEGER NOT NULL CHECK (years BETWEEN 1 AND 10),
  price_minor      BIGINT NOT NULL CHECK (price_minor >= 0),
  currency         CHAR(3) NOT NULL,
  external_ref     TEXT,
  reason           TEXT,
  version          INTEGER NOT NULL DEFAULT 1,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);
-- Only one unresolved registration attempt per name at a time (serializes concurrent buys).
CREATE UNIQUE INDEX operations_one_open_register ON operations (name_alabel)
  WHERE action = 'register'
    AND state IN ('ACCEPTED', 'QUEUED', 'SUBMITTING', 'PENDING_EXTERNAL', 'UNKNOWN_OUTCOME', 'REVIEW_REQUIRED');
CREATE INDEX operations_unresolved ON operations (state) WHERE state IN ('SUBMITTING', 'UNKNOWN_OUTCOME', 'REVIEW_REQUIRED');
