-- Zoiko Mail: forgotten-password reset from the webmail sign-in page.
-- Each mailbox may have a recovery email; a 6-digit code is sent there (only its hash is stored).
ALTER TABLE mailboxes ADD COLUMN IF NOT EXISTS recovery_email TEXT;

CREATE TABLE IF NOT EXISTS mailbox_reset_codes (
  address      TEXT PRIMARY KEY,
  code_hash    TEXT NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
