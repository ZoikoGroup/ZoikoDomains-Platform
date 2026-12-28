-- Fix internal_transfers tenant columns: tenant IDs in this system are customer-ID strings
-- (e.g. "25823862"), not UUIDs. The original 074 migration typed from_tenant_id/to_tenant_id as
-- UUID, so every INSERT with a real tenant failed ("invalid input syntax for type uuid") and
-- internal transfers never worked in production. Widen them to TEXT, matching domains.tenant_id.
-- Rollback: not reversible without data loss if non-UUID tenant ids exist; to revert type only:
--   ALTER TABLE internal_transfers ALTER COLUMN from_tenant_id TYPE UUID USING from_tenant_id::uuid,
--     ALTER COLUMN to_tenant_id TYPE UUID USING to_tenant_id::uuid;

ALTER TABLE internal_transfers
  ALTER COLUMN from_tenant_id TYPE TEXT USING from_tenant_id::text,
  ALTER COLUMN to_tenant_id   TYPE TEXT USING to_tenant_id::text;
