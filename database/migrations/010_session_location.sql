ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS location TEXT;
