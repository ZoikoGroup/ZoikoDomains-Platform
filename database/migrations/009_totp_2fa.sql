-- Zoiko Domains: TOTP 2FA secret storage & single-use login 2FA challenges.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS totp_secret TEXT;

CREATE TABLE IF NOT EXISTS two_factor_challenges (
  challenge_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  remember_me  BOOLEAN NOT NULL DEFAULT false,
  attempts     INTEGER NOT NULL DEFAULT 0,
  expires_at   TIMESTAMPTZ NOT NULL,
  consumed_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS two_factor_challenges_expires ON two_factor_challenges (expires_at);
