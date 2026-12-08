-- Allow post-expiry reminder milestones (e.g. -1 for D+1 Expired, -25 for Redemption Cutoff).
ALTER TABLE expiry_reminders
  DROP CONSTRAINT IF EXISTS expiry_reminders_days_before_check;

ALTER TABLE expiry_reminders
  ADD CONSTRAINT expiry_reminders_days_before_check CHECK (days_before >= -365);
