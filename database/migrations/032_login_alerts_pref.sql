ALTER TABLE email_preferences
  ADD COLUMN IF NOT EXISTS login_alerts_on BOOLEAN NOT NULL DEFAULT true;
