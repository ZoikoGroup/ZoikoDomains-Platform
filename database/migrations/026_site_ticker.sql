-- Admin-configurable site-wide announcement ticker with optional expiry timestamp.
CREATE TABLE IF NOT EXISTS site_ticker (
  id         INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled    BOOLEAN NOT NULL DEFAULT false,
  message    TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO site_ticker (id, enabled, message)
VALUES (1, false, '')
ON CONFLICT (id) DO NOTHING;
