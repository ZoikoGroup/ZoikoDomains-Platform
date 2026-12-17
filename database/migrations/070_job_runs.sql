-- History of background lifecycle passes (scheduled and run by an admin). Kept for 30 days.
CREATE TABLE IF NOT EXISTS job_runs (
  run_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger      TEXT NOT NULL CHECK (trigger IN ('scheduled', 'manual')),
  steps        TEXT[] NOT NULL DEFAULT '{}',
  started_by   TEXT,
  started_at   TIMESTAMPTZ NOT NULL,
  duration_ms  INTEGER NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('OK', 'ERRORS', 'FAILED')),
  summary      JSONB NOT NULL DEFAULT '{}'::jsonb,
  errors       JSONB NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS job_runs_started ON job_runs (started_at DESC);
