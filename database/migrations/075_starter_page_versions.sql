-- Starter websites: the version that was live before the current one (so the owner can go back to
-- it), and when the owner accepted the acceptable-use rules for publishing.
ALTER TABLE domain_starter_pages
  ADD COLUMN IF NOT EXISTS previous_published    jsonb,
  ADD COLUMN IF NOT EXISTS previous_published_at timestamptz,
  ADD COLUMN IF NOT EXISTS rules_accepted_at     timestamptz,
  ADD COLUMN IF NOT EXISTS rules_version         text;
