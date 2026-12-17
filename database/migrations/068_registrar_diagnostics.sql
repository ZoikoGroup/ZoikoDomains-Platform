-- Registrar (Openprovider) API call log and diagnostics settings. The log is kept for 14 days.
CREATE TABLE IF NOT EXISTS registrar_api_log (
  log_id       BIGSERIAL PRIMARY KEY,
  at           TIMESTAMPTZ NOT NULL,
  account_id   TEXT NOT NULL,
  method       TEXT NOT NULL,
  operation    TEXT NOT NULL,
  status       INTEGER,
  ok           BOOLEAN NOT NULL,
  duration_ms  INTEGER NOT NULL,
  error        TEXT
);
CREATE INDEX IF NOT EXISTS registrar_api_log_at ON registrar_api_log (at DESC);
CREATE INDEX IF NOT EXISTS registrar_api_log_failed ON registrar_api_log (at DESC) WHERE NOT ok;

-- Small key/value settings for registrar monitoring (balance thresholds, last alert sent).
CREATE TABLE IF NOT EXISTS registrar_settings (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_by  TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
