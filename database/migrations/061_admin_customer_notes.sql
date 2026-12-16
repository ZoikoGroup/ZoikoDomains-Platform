-- Internal notes admins keep on a customer (never shown to the customer).
CREATE TABLE IF NOT EXISTS admin_customer_notes (
  note_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  author_user_id UUID NOT NULL,
  author_email   TEXT NOT NULL,
  note           TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS admin_customer_notes_user_idx ON admin_customer_notes (user_id, created_at DESC);
