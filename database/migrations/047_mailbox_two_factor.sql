-- Zoiko Mail: optional two-factor authentication for direct webmail sign-in.
-- Turned on by the mailbox user inside webmail. One-click "Open webmail" from Zoiko Domains skips it
-- (that path already requires the Zoiko account sign-in).
-- secret: TOTP seed, encrypted with DATA_ENCRYPTION_KEY. backup_code_hashes: SHA-256 of unused backup codes.
-- last_step: last accepted 30-second step, so a code cannot be used twice.
CREATE TABLE IF NOT EXISTS mailbox_two_factor (
  address             TEXT PRIMARY KEY,
  secret              TEXT NOT NULL,
  backup_code_hashes  TEXT[] NOT NULL DEFAULT '{}',
  last_step           BIGINT NOT NULL DEFAULT 0,
  enabled_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
