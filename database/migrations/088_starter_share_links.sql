-- Short links that show a project's saved draft to anyone, for a limited time. A project has one live link;
-- making a new one replaces it. Deleting the project removes its link.
CREATE TABLE IF NOT EXISTS starter_share_links (
  code       text PRIMARY KEY,
  tenant_id  text NOT NULL,
  project_id uuid NOT NULL REFERENCES domain_starter_pages(project_id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS starter_share_links_project_idx ON starter_share_links (project_id);
