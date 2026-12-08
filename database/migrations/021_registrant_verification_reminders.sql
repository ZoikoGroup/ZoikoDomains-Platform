-- ICANN registrant email verification: one reminder per domain per (deadline, threshold).
CREATE TABLE IF NOT EXISTS verification_reminders (
  domain_id uuid NOT NULL REFERENCES domains(domain_id) ON DELETE CASCADE,
  reminder_key text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (domain_id, reminder_key)
);
