-- Public abuse reports (ICANN RAA 3.18): anyone can report a domain without an account.
CREATE TABLE IF NOT EXISTS abuse_reports (
  report_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference       TEXT NOT NULL UNIQUE,
  category        TEXT NOT NULL CHECK (category IN ('phishing', 'malware', 'spam', 'fraud', 'botnet', 'trademark', 'illegal_content', 'other')),
  domain_name     TEXT NOT NULL,
  evidence_urls   TEXT[] NOT NULL DEFAULT '{}',
  description     TEXT NOT NULL,
  reporter_name   TEXT,
  reporter_email  TEXT NOT NULL,
  reporter_type   TEXT NOT NULL DEFAULT 'public' CHECK (reporter_type IN ('public', 'law_enforcement')),
  reporter_ip     TEXT,
  -- Whether the domain is registered with us at the time of the report.
  domain_managed  BOOLEAN NOT NULL DEFAULT false,
  status          TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'ACTIONED', 'REJECTED')),
  admin_note      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS abuse_reports_status_idx ON abuse_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS abuse_reports_domain_idx ON abuse_reports (domain_name);
