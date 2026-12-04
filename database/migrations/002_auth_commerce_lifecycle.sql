-- Zoiko Domains: authentication, server quotes, checkout orders, renewals & notifications.

CREATE TABLE users (
  user_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            TEXT NOT NULL,
  email                TEXT NOT NULL UNIQUE,
  password_hash        TEXT NOT NULL,
  display_name         TEXT NOT NULL,
  first_name           TEXT,
  last_name            TEXT,
  account_type         TEXT CHECK (account_type IN ('personal', 'business')),
  company_name         TEXT,
  country              TEXT,
  phone                TEXT,
  address_line1        TEXT,
  city                 TEXT,
  state_region         TEXT,
  postal_code          TEXT,
  email_verified       BOOLEAN NOT NULL DEFAULT false,
  onboarding_completed BOOLEAN NOT NULL DEFAULT false,
  two_factor_enabled   BOOLEAN NOT NULL DEFAULT false,
  two_factor_method    TEXT CHECK (two_factor_method IN ('authenticator', 'sms')),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE auth_sessions (
  session_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX auth_sessions_user ON auth_sessions (user_id);

CREATE TABLE otp_challenges (
  challenge_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL,
  purpose       TEXT NOT NULL CHECK (purpose IN ('signup_verify', 'password_reset')),
  code_hash     TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  expires_at    TIMESTAMPTZ NOT NULL,
  consumed_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX otp_challenges_lookup ON otp_challenges (email, purpose, created_at DESC);

ALTER TABLE domains
  ADD COLUMN IF NOT EXISTS auto_renew BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS registrar_lock BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS dnssec_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS privacy_enabled BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE operations DROP CONSTRAINT IF EXISTS operations_action_check;
ALTER TABLE operations ADD CONSTRAINT operations_action_check CHECK (action IN ('register', 'renew'));
CREATE INDEX IF NOT EXISTS operations_tenant_created ON operations (tenant_id, created_at DESC);

CREATE TABLE quotes (
  quote_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         TEXT NOT NULL,
  user_id           UUID NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  domain_alabel     TEXT NOT NULL,
  domain_ulabel     TEXT NOT NULL,
  tld               TEXT NOT NULL,
  operation         TEXT NOT NULL CHECK (operation IN ('REGISTER', 'RENEW')),
  years             INTEGER NOT NULL CHECK (years BETWEEN 1 AND 10),
  unit_price_minor  BIGINT NOT NULL CHECK (unit_price_minor >= 0),
  renewal_minor     BIGINT NOT NULL CHECK (renewal_minor >= 0),
  total_minor       BIGINT NOT NULL CHECK (total_minor >= 0),
  currency          CHAR(3) NOT NULL DEFAULT 'USD',
  premium           BOOLEAN NOT NULL DEFAULT false,
  sponsor_id        TEXT NOT NULL,
  quote_hash        TEXT NOT NULL,
  expires_at        TIMESTAMPTZ NOT NULL,
  consumed_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX quotes_tenant_created ON quotes (tenant_id, created_at DESC);

CREATE TABLE orders (
  order_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         TEXT NOT NULL,
  user_id           UUID NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  quote_id          UUID NOT NULL REFERENCES quotes (quote_id),
  idempotency_key   TEXT NOT NULL,
  payment_state     TEXT NOT NULL CHECK (payment_state IN ('AUTHORIZED', 'CAPTURED', 'FAILED', 'VOIDED', 'REFUNDED')),
  fulfillment_state TEXT NOT NULL CHECK (fulfillment_state IN ('PENDING', 'CONFIRMED', 'FAILED', 'UNKNOWN')),
  operation_id      UUID REFERENCES operations (operation_id),
  domain_id         UUID REFERENCES domains (domain_id),
  domain_alabel     TEXT NOT NULL,
  years             INTEGER NOT NULL,
  total_minor       BIGINT NOT NULL,
  currency          CHAR(3) NOT NULL,
  auto_renew        BOOLEAN NOT NULL DEFAULT false,
  consent_version   TEXT NOT NULL,
  accepted_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX orders_tenant_created ON orders (tenant_id, created_at DESC);

CREATE TABLE notifications (
  notification_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        TEXT NOT NULL,
  category         TEXT NOT NULL CHECK (category IN ('security', 'registration', 'renewal', 'billing', 'account')),
  title            TEXT NOT NULL,
  detail           TEXT NOT NULL,
  target_route     TEXT NOT NULL,
  action_required  BOOLEAN NOT NULL DEFAULT false,
  read_at          TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_tenant_created ON notifications (tenant_id, created_at DESC);
