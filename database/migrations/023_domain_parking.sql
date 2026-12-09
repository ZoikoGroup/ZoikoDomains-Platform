-- Parked page per domain. A row exists once parking was decided (by the owner or by the
-- automatic parking of unused domains), so an owner's "off" is never overridden.
CREATE TABLE IF NOT EXISTS domain_parking (
  domain_id uuid PRIMARY KEY REFERENCES domains(domain_id) ON DELETE CASCADE,
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
