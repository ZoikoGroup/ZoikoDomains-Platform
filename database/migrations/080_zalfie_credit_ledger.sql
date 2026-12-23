-- Zalfie credit ledger (ZD-ZAL-COM-001, ZC-03).
-- Balances live in buckets (trial, plan, pack). Every AI job is one row in the journal.
-- A job RESERVES credits first, then SETTLES (charges the real amount once) or RELEASES (charges nothing).
-- The database itself refuses a negative balance and a repeated request key.
-- Rollback: DROP TABLE zalfie_usage_journal, zalfie_credit_buckets;

CREATE TABLE IF NOT EXISTS zalfie_credit_buckets (
  bucket_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   text NOT NULL,
  -- Trial and plan credits belong to one site. Pack credits are NULL: usable on any of the customer's sites.
  domain_id   uuid,
  kind        text NOT NULL CHECK (kind IN ('trial', 'plan', 'pack')),
  granted     integer NOT NULL CHECK (granted > 0),
  remaining   integer NOT NULL,
  -- Plan credits expire at the next monthly refresh, which is how "no rollover" works.
  expires_at  timestamptz,
  -- Makes a grant safe to repeat (for example a monthly refresh run twice): the same key never grants twice.
  grant_key   text UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (remaining >= 0 AND remaining <= granted),
  CHECK ((kind = 'pack' AND domain_id IS NULL) OR (kind <> 'pack' AND domain_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS zalfie_credit_buckets_owner_idx ON zalfie_credit_buckets (tenant_id, domain_id, kind);

CREATE TABLE IF NOT EXISTS zalfie_usage_journal (
  job_id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         text NOT NULL,
  domain_id         uuid NOT NULL,
  idempotency_key   text NOT NULL,
  action            text NOT NULL,
  units_reserved    integer NOT NULL CHECK (units_reserved >= 0),
  units_settled     integer NOT NULL DEFAULT 0 CHECK (units_settled >= 0),
  units_released    integer NOT NULL DEFAULT 0 CHECK (units_released >= 0),
  -- Which buckets the reserved credits came from, so a release puts them back in the right place.
  breakdown         jsonb NOT NULL DEFAULT '[]'::jsonb,
  status            text NOT NULL CHECK (status IN ('reserved', 'settled', 'released')),
  reason            text,
  -- What the AI supplier cost us, in millionths of a dollar. Recorded even when the customer pays nothing.
  vendor_cost_micros bigint NOT NULL DEFAULT 0 CHECK (vendor_cost_micros >= 0),
  created_at        timestamptz NOT NULL DEFAULT now(),
  settled_at        timestamptz,
  CHECK (units_settled + units_released <= units_reserved),
  -- The same request key can never charge twice.
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS zalfie_usage_journal_open_idx ON zalfie_usage_journal (status, created_at) WHERE status = 'reserved';
CREATE INDEX IF NOT EXISTS zalfie_usage_journal_domain_idx ON zalfie_usage_journal (tenant_id, domain_id, created_at);
