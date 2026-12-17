-- ICANN compliance & domain holds: clientHold, serverHold, UDRP dispute locks, and WDRP tracking.

ALTER TABLE domains
  ADD COLUMN IF NOT EXISTS hold_type        TEXT CHECK (hold_type IN ('CLIENT_HOLD', 'SERVER_HOLD', 'UDRP_LOCK')),
  ADD COLUMN IF NOT EXISTS hold_reason      TEXT,
  ADD COLUMN IF NOT EXISTS hold_by          TEXT,
  ADD COLUMN IF NOT EXISTS hold_at          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_wdrp_sent_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS domains_hold_type_idx ON domains (hold_type) WHERE hold_type IS NOT NULL;
