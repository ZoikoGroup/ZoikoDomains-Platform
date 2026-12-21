CREATE TABLE IF NOT EXISTS internal_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id UUID NOT NULL,
  domain_name TEXT NOT NULL,
  from_tenant_id UUID NOT NULL,
  to_tenant_id UUID NOT NULL,
  recipient_customer_id TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  update_registrant_details BOOLEAN NOT NULL DEFAULT TRUE,
  accepted_terms BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_internal_transfers_to_tenant ON internal_transfers (to_tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_internal_transfers_from_tenant ON internal_transfers (from_tenant_id, status);
