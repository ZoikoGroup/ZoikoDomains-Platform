-- Admin roles: super_admin (everything), support (customers, tickets, abuse), finance (billing, pricing).
-- NULL on an existing admin means super_admin, so nobody loses access when this is applied.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS admin_role TEXT
  CHECK (admin_role IS NULL OR admin_role IN ('super_admin', 'support', 'finance'));
