-- Zoiko Mail: one-click webmail sign-in from Zoiko Domains.
-- The mailbox password, encrypted (AES-256-GCM) with MAILBOX_VAULT_KEY, saved whenever it is set
-- or used through Zoiko (create, change, reset, webmail sign-in). Never stored in plain text.
CREATE TABLE IF NOT EXISTS mailbox_secrets (
  address     TEXT PRIMARY KEY,
  secret      TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
