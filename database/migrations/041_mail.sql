-- Zoiko Mail: email service built into ZoikoDomains (mailboxes hosted by a provider behind MailHostAdapter).
-- Tenant ids are TEXT like the rest of ZoikoDomains.

CREATE TABLE IF NOT EXISTS mail_plans (
  code                   TEXT PRIMARY KEY,
  name                   TEXT NOT NULL,
  storage_gb             INTEGER NOT NULL CHECK (storage_gb > 0),
  price_month_minor      INTEGER NOT NULL CHECK (price_month_minor >= 0),
  price_year_minor       INTEGER NOT NULL CHECK (price_year_minor >= 0),
  -- What the provider charges us per mailbox per month (margin guard input).
  wholesale_month_minor  INTEGER NOT NULL CHECK (wholesale_month_minor >= 0),
  currency               CHAR(3) NOT NULL DEFAULT 'USD',
  active                 BOOLEAN NOT NULL DEFAULT true,
  sort_order             INTEGER NOT NULL DEFAULT 0,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Placeholder retail price until the business decides (Openprovider wholesale ~$0.70/mailbox/month, 15 GB).
INSERT INTO mail_plans (code, name, storage_gb, price_month_minor, price_year_minor, wholesale_month_minor, sort_order)
VALUES ('business', 'Business Email', 15, 199, 1990, 70, 1)
ON CONFLICT (code) DO NOTHING;

-- Seats a workspace has paid for. One live subscription per workspace.
CREATE TABLE IF NOT EXISTS mail_subscriptions (
  subscription_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              TEXT NOT NULL,
  plan_code              TEXT NOT NULL REFERENCES mail_plans (code),
  seats                  INTEGER NOT NULL CHECK (seats >= 0),
  billing_interval       TEXT NOT NULL CHECK (billing_interval IN ('MONTH', 'YEAR')),
  status                 TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELED')),
  current_period_end     TIMESTAMPTZ NOT NULL,
  cancel_at_period_end   BOOLEAN NOT NULL DEFAULT false,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_subscriptions_live_idx
  ON mail_subscriptions (tenant_id) WHERE status <> 'CANCELED';

-- A domain with email turned on. A domain name can have email in only one workspace.
CREATE TABLE IF NOT EXISTS mail_domains (
  mail_domain_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              TEXT NOT NULL,
  domain_id              UUID,
  domain_name            TEXT NOT NULL,
  dns_mode               TEXT NOT NULL CHECK (dns_mode IN ('MANAGED', 'EXTERNAL')),
  status                 TEXT NOT NULL DEFAULT 'PENDING_DNS' CHECK (status IN ('PENDING_DNS', 'ACTIVE', 'SUSPENDED')),
  provider_ref           TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_domains_name_idx ON mail_domains (domain_name);
CREATE INDEX IF NOT EXISTS mail_domains_tenant_idx ON mail_domains (tenant_id);

CREATE TABLE IF NOT EXISTS mailboxes (
  mailbox_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              TEXT NOT NULL,
  mail_domain_id         UUID NOT NULL REFERENCES mail_domains (mail_domain_id) ON DELETE RESTRICT,
  local_part             TEXT NOT NULL,
  address                TEXT NOT NULL,
  display_name           TEXT NOT NULL,
  status                 TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  extra_storage_gb       INTEGER NOT NULL DEFAULT 0 CHECK (extra_storage_gb >= 0),
  used_mb                INTEGER NOT NULL DEFAULT 0,
  provider_ref           TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mailboxes_address_idx ON mailboxes (address);
CREATE INDEX IF NOT EXISTS mailboxes_tenant_idx ON mailboxes (tenant_id);

CREATE TABLE IF NOT EXISTS mail_aliases (
  alias_id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              TEXT NOT NULL,
  mailbox_id             UUID NOT NULL REFERENCES mailboxes (mailbox_id) ON DELETE CASCADE,
  address                TEXT NOT NULL,
  provider_ref           TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_aliases_address_idx ON mail_aliases (address);

CREATE TABLE IF NOT EXISTS mail_forwards (
  forward_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              TEXT NOT NULL,
  mail_domain_id         UUID NOT NULL REFERENCES mail_domains (mail_domain_id) ON DELETE CASCADE,
  source_address         TEXT NOT NULL,
  targets                TEXT[] NOT NULL,
  provider_ref           TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mail_forwards_source_idx ON mail_forwards (source_address);

-- Activity log shown to the customer and used for support.
CREATE TABLE IF NOT EXISTS mail_events (
  event_id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              TEXT NOT NULL,
  actor_user_id          UUID,
  action                 TEXT NOT NULL,
  target                 TEXT NOT NULL,
  detail                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mail_events_tenant_idx ON mail_events (tenant_id, created_at DESC);
