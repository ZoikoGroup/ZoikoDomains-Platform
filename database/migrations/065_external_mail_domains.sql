-- Email on a domain registered at another registrar ("use my own domain").
-- Such a domain has no domain_id. It waits in PENDING_VERIFICATION until an admin has verified
-- ownership in the Openprovider control panel (no API for it); only then can mailboxes be made.
ALTER TABLE mail_domains DROP CONSTRAINT IF EXISTS mail_domains_status_check;
ALTER TABLE mail_domains ADD CONSTRAINT mail_domains_status_check
  CHECK (status IN ('PENDING_VERIFICATION', 'PENDING_DNS', 'ACTIVE', 'SUSPENDED'));

-- Code from the Openprovider panel, published by the customer as
-- TXT _openprovider-domain-verification.<domain>.
ALTER TABLE mail_domains ADD COLUMN IF NOT EXISTS verification_code TEXT;
ALTER TABLE mail_domains ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
ALTER TABLE mail_domains ADD COLUMN IF NOT EXISTS verified_by TEXT;

CREATE INDEX IF NOT EXISTS mail_domains_pending_verification_idx
  ON mail_domains (created_at) WHERE status = 'PENDING_VERIFICATION';
