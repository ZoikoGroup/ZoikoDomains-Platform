-- Fraud & risk: orders held for review, the review queue, and the blocklist.

-- True while an order is waiting for an admin decision (the card is only authorized, nothing is registered).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS fraud_hold BOOLEAN NOT NULL DEFAULT false;

-- One row per checkout that tripped a risk rule and was held (it can cover several orders).
CREATE TABLE IF NOT EXISTS fraud_reviews (
  review_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         TEXT NOT NULL,
  user_id           UUID,
  order_ids         UUID[] NOT NULL,
  payment_intent_id TEXT,
  reasons           JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_minor       INTEGER NOT NULL,
  currency          CHAR(3) NOT NULL,
  client_ip         TEXT,
  status            TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED')),
  decided_by        TEXT,
  decision_reason   TEXT,
  decided_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fraud_reviews_status_idx ON fraud_reviews (status, created_at DESC);

-- Blocked IP addresses, email addresses, email domains and domain names (domain names may use * as a wildcard).
CREATE TABLE IF NOT EXISTS fraud_blocklist (
  entry_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       TEXT NOT NULL CHECK (kind IN ('email', 'email_domain', 'ip', 'domain')),
  value      TEXT NOT NULL,
  reason     TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (kind, value)
);
