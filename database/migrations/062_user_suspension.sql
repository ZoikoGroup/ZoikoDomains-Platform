-- Admin account suspension: a suspended user cannot sign in and all sessions stop working.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS suspended_at     TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspended_reason TEXT,
  ADD COLUMN IF NOT EXISTS suspended_by     TEXT;
