-- User email notification preferences & immutable delivery audit log.

CREATE TABLE IF NOT EXISTS email_preferences (
  user_id                  UUID PRIMARY KEY REFERENCES users (user_id) ON DELETE CASCADE,
  domain_registration_on   BOOLEAN NOT NULL DEFAULT true,
  dns_and_ssl_alerts_on    BOOLEAN NOT NULL DEFAULT true,
  product_updates_on       BOOLEAN NOT NULL DEFAULT false,
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Note: Mandatory emails (OTPs, password resets, billing receipts, expiry warnings,
-- domain unlock, auth-code access, ownership changes, transfers, delete/restore)
-- have NO opt-out columns and are always sent.

CREATE TABLE IF NOT EXISTS email_delivery_logs (
  delivery_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID REFERENCES users (user_id) ON DELETE SET NULL,
  recipient      TEXT NOT NULL,
  event_key      TEXT NOT NULL,
  subject        TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('SENT', 'SKIPPED_OPT_OUT', 'DEV_NOOP', 'FAILED')),
  provider_id    TEXT,
  error_message  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_delivery_user_idx ON email_delivery_logs (user_id, created_at DESC);
