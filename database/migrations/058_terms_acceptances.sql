-- Proof of consent: who accepted the terms for an order, which version, when, and from where.
-- Append-only evidence for disputes and refund claims. Never updated or deleted by the app.
CREATE TABLE IF NOT EXISTS terms_acceptances (
  acceptance_id  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id       UUID NOT NULL REFERENCES orders (order_id) ON DELETE CASCADE,
  tenant_id      TEXT NOT NULL,
  user_id        UUID NOT NULL,
  user_email     TEXT NOT NULL,
  terms_version  TEXT NOT NULL,
  ip_address     TEXT,
  user_agent     TEXT,
  accepted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id, terms_version)
);
CREATE INDEX IF NOT EXISTS terms_acceptances_order_idx ON terms_acceptances (order_id);
