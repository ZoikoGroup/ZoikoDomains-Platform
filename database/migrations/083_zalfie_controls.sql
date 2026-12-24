-- Zalfie stage 7: admin controls (free-preview pause, abuse flags, blocks, second-approver requests),
-- chargebacks, and the data the finance reports and clean-up job need.
-- Rollback: DROP TABLE zalfie_disputes, zalfie_change_requests, zalfie_blocks, zalfie_flags, zalfie_settings;
--           ALTER TABLE zalfie_usage_journal DROP COLUMN is_trial; ALTER TABLE zalfie_trials DROP COLUMN draft_purged_at;
--           (and put the zalfie_charges status check back without CHARGEBACK)

-- Which AI jobs were free-preview jobs, so free-preview spend can be added up by day.
ALTER TABLE zalfie_usage_journal ADD COLUMN IF NOT EXISTS is_trial boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS zalfie_usage_journal_time_idx ON zalfie_usage_journal (created_at);

-- When an expired, never-bought preview had its draft deleted (so the clean-up does it once).
ALTER TABLE zalfie_trials ADD COLUMN IF NOT EXISTS draft_purged_at timestamptz;

-- A payment lost to a chargeback.
ALTER TABLE zalfie_charges DROP CONSTRAINT IF EXISTS zalfie_charges_status_check;
ALTER TABLE zalfie_charges ADD CONSTRAINT zalfie_charges_status_check
  CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'UNKNOWN', 'VOID', 'REFUNDED', 'CHARGEBACK'));

CREATE TABLE IF NOT EXISTS zalfie_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Things an admin should look at. One per (kind, dedupe_key), so a noisy event does not flood the list.
CREATE TABLE IF NOT EXISTS zalfie_flags (
  flag_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL,
  subject      text NOT NULL,
  dedupe_key   text NOT NULL,
  detail       jsonb NOT NULL DEFAULT '{}'::jsonb,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewed', 'dismissed')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  reviewed_by  text,
  reviewed_at  timestamptz,
  UNIQUE (kind, dedupe_key)
);
CREATE INDEX IF NOT EXISTS zalfie_flags_status_idx ON zalfie_flags (status, created_at DESC);

-- Networks (stored only as one-way hashes) and domain names that may not start a free preview.
CREATE TABLE IF NOT EXISTS zalfie_blocks (
  block_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('ip_hash', 'domain')),
  value       text NOT NULL,
  reason      text NOT NULL,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, value)
);

-- Changes to live pricing that wait for a second admin.
CREATE TABLE IF NOT EXISTS zalfie_change_requests (
  request_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          text NOT NULL CHECK (kind IN ('plan', 'credit_cost')),
  summary       text NOT NULL,
  payload       jsonb NOT NULL,
  requested_by  text NOT NULL,
  requested_at  timestamptz NOT NULL DEFAULT now(),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by    text,
  decided_at    timestamptz,
  decision_note text,
  -- The database itself refuses a change approved by the person who asked for it.
  CHECK (status <> 'approved' OR decided_by IS DISTINCT FROM requested_by)
);
CREATE INDEX IF NOT EXISTS zalfie_change_requests_status_idx ON zalfie_change_requests (status, requested_at DESC);

CREATE TABLE IF NOT EXISTS zalfie_disputes (
  dispute_id       text PRIMARY KEY,
  charge_id        uuid NOT NULL REFERENCES zalfie_charges (charge_id),
  tenant_id        text NOT NULL,
  amount_minor     bigint NOT NULL,
  currency         text NOT NULL,
  reason           text,
  status           text NOT NULL,
  evidence_due_by  timestamptz,
  outcome          text CHECK (outcome IN ('won', 'lost')),
  opened_at        timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  closed_at        timestamptz
);
CREATE INDEX IF NOT EXISTS zalfie_disputes_charge_idx ON zalfie_disputes (charge_id);
