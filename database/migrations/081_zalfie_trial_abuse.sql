-- Zalfie free-trial abuse controls (ZD-ZAL-COM-001, trial rules).
-- Stores a one-way hash of the network address a trial was started from (never the address itself),
-- so a burst of trials from one place can be slowed down.
-- Rollback: DROP INDEX zalfie_trials_ip_idx; ALTER TABLE zalfie_trials DROP COLUMN start_ip_hash;
ALTER TABLE zalfie_trials ADD COLUMN IF NOT EXISTS start_ip_hash text;
CREATE INDEX IF NOT EXISTS zalfie_trials_ip_idx ON zalfie_trials (start_ip_hash, started_at) WHERE start_ip_hash IS NOT NULL;
