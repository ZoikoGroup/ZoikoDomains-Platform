-- Tenant ids are text everywhere else (e.g. "personal-name-7084b6-2"); bulk_jobs was created as uuid,
-- so saving any bulk job failed with "invalid input syntax for type uuid".
ALTER TABLE bulk_jobs
  ALTER COLUMN tenant_id TYPE TEXT USING tenant_id::text;
