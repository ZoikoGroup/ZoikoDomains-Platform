-- Website projects no longer belong to a domain from the start. A draft is its own project (project_id) and
-- is attached to a domain only when the owner publishes it. Existing sites keep working: their project_id is
-- their domain_id, and they stay attached to that domain.
ALTER TABLE domain_starter_pages ADD COLUMN IF NOT EXISTS project_id uuid;
UPDATE domain_starter_pages SET project_id = domain_id WHERE project_id IS NULL;
ALTER TABLE domain_starter_pages ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE domain_starter_pages DROP CONSTRAINT IF EXISTS domain_starter_pages_pkey;
ALTER TABLE domain_starter_pages ADD PRIMARY KEY (project_id);
ALTER TABLE domain_starter_pages ALTER COLUMN domain_id DROP NOT NULL;
-- One project per domain, while any number of drafts have no domain yet.
CREATE UNIQUE INDEX IF NOT EXISTS domain_starter_pages_domain_uq ON domain_starter_pages (domain_id) WHERE domain_id IS NOT NULL;
