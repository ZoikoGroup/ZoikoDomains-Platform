-- Starter website per domain. The owner's edits (and chat changes) go to `draft`; the public
-- server only ever reads `published`, which changes only when the owner presses Publish.
CREATE TABLE IF NOT EXISTS domain_starter_pages (
  domain_id        uuid PRIMARY KEY REFERENCES domains(domain_id) ON DELETE CASCADE,
  tenant_id        text NOT NULL,
  draft            jsonb NOT NULL,
  published        jsonb,
  published_at     timestamptz,
  -- Set by an admin after an abuse report: the page stops being served and cannot be published.
  suspended_at     timestamptz,
  suspended_by     text,
  suspended_reason text,
  draft_updated_at timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS domain_starter_pages_tenant_idx ON domain_starter_pages (tenant_id);

-- How much of the AI text drafting each customer has used, per day (UTC). Gives the daily limit
-- per customer and, summed over a month, the monthly spending cap.
CREATE TABLE IF NOT EXISTS website_ai_usage (
  tenant_id   text NOT NULL,
  day         date NOT NULL,
  generations integer NOT NULL DEFAULT 0,
  cost_micros bigint NOT NULL DEFAULT 0,   -- estimated cost in millionths of a US dollar
  PRIMARY KEY (tenant_id, day)
);
CREATE INDEX IF NOT EXISTS website_ai_usage_day_idx ON website_ai_usage (day);
