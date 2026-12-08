-- Track ICANN 60-day transfer lock expiry after a domain registrant/owner change.
ALTER TABLE domains
  ADD COLUMN IF NOT EXISTS transfer_lock_until TIMESTAMPTZ;
