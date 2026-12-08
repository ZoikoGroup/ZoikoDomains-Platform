-- Support multiple announcement messages in site_ticker.
ALTER TABLE site_ticker
  ADD COLUMN IF NOT EXISTS messages JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE site_ticker
SET messages = jsonb_build_array(message)
WHERE jsonb_array_length(messages) = 0 AND length(trim(message)) > 0;
