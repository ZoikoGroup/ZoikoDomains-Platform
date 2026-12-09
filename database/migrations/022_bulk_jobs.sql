-- Bulk tools: one job per bulk action, one item per domain line. Kept as the permanent
-- record of what was requested and what happened to each domain.
CREATE TABLE IF NOT EXISTS bulk_jobs (
  job_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  actor_email text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('SEARCH', 'REGISTER', 'TRANSFER', 'DNS')),
  summary text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bulk_jobs_tenant_created ON bulk_jobs (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bulk_job_items (
  job_id uuid NOT NULL REFERENCES bulk_jobs(job_id) ON DELETE CASCADE,
  seq integer NOT NULL,
  subject text NOT NULL,
  status text NOT NULL CHECK (status IN ('PENDING', 'SUCCEEDED', 'FAILED', 'SKIPPED')),
  detail text NOT NULL DEFAULT '',
  quote_id uuid NULL,
  order_id uuid NULL,
  amount_minor integer NULL,
  currency text NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, seq)
);
