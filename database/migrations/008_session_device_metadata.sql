-- Capture device name, user agent, and IP address on user sessions

ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS device_name TEXT,
  ADD COLUMN IF NOT EXISTS user_agent  TEXT,
  ADD COLUMN IF NOT EXISTS ip_address  TEXT;
