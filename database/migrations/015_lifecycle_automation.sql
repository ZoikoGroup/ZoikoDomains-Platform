-- Zoiko Domains: background lifecycle automation
--  * inbound transfers become real operations that stay PENDING_EXTERNAL until the
--    registrar confirms them (previously they were marked owned immediately)
--  * DELETED lifecycle state (used by delete/restore; was rejected by the old CHECK)
--  * expiry reminder de-duplication and auto-renew attempt history

ALTER TABLE operations DROP CONSTRAINT IF EXISTS operations_action_check;
ALTER TABLE operations ADD CONSTRAINT operations_action_check
  CHECK (action IN ('register', 'renew', 'transfer'));

-- Only one unresolved inbound transfer per name at a time.
CREATE UNIQUE INDEX IF NOT EXISTS operations_one_open_transfer ON operations (name_alabel)
  WHERE action = 'transfer'
    AND state IN ('ACCEPTED', 'QUEUED', 'SUBMITTING', 'PENDING_EXTERNAL', 'UNKNOWN_OUTCOME', 'REVIEW_REQUIRED');

-- Customer's auto-renew choice travels with the operation (needed when a transfer completes later).
ALTER TABLE operations ADD COLUMN IF NOT EXISTS auto_renew BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS operations_pending_external ON operations (state, updated_at)
  WHERE state IN ('SUBMITTING', 'PENDING_EXTERNAL', 'UNKNOWN_OUTCOME');

ALTER TABLE domains DROP CONSTRAINT IF EXISTS domains_lifecycle_state_check;
ALTER TABLE domains ADD CONSTRAINT domains_lifecycle_state_check
  CHECK (lifecycle_state IN ('ACTIVE', 'EXPIRED', 'DELETED', 'TRANSFERRED_OUT', 'RELEASED'));

CREATE INDEX IF NOT EXISTS domains_expiring ON domains (expires_at)
  WHERE lifecycle_state = 'ACTIVE';

-- One reminder per domain, per expiry date, per threshold (e.g. 30/7/1 days).
CREATE TABLE IF NOT EXISTS expiry_reminders (
  domain_id    UUID NOT NULL REFERENCES domains (domain_id) ON DELETE CASCADE,
  expires_at   TIMESTAMPTZ NOT NULL,
  days_before  INTEGER NOT NULL CHECK (days_before >= 0),
  sent_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (domain_id, expires_at, days_before)
);

-- Every automatic renewal attempt (charge + registrar renew) for audit and back-off.
CREATE TABLE IF NOT EXISTS auto_renew_attempts (
  attempt_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id     UUID NOT NULL REFERENCES domains (domain_id) ON DELETE CASCADE,
  tenant_id     TEXT NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  outcome       TEXT NOT NULL CHECK (outcome IN (
                  'RENEWED', 'PENDING', 'PAYMENT_FAILED', 'NO_PAYMENT_METHOD', 'REGISTRAR_FAILED', 'ERROR')),
  detail        TEXT,
  order_id      UUID,
  attempted_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auto_renew_attempts_domain ON auto_renew_attempts (domain_id, expires_at, attempted_at DESC);
