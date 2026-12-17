-- Admin billing controls: partial refunds, account credits, tracked payment disputes, tax exemption.

-- How much of an order's card payment (price + tax) has been refunded so far. The order moves to
-- REFUNDED only once everything is refunded; until then it stays CAPTURED.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_minor INTEGER NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0);

-- Tax exemption set by an admin (needs the customer's tax ID on file and a written reason).
ALTER TABLE users ADD COLUMN IF NOT EXISTS tax_exempt BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS tax_exempt_reason TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS tax_exempt_by TEXT;

-- Ledger of account credits. Positive = credit given, negative = credit used or removed.
-- A customer's balance is the sum of their rows (per currency). Append-only.
CREATE TABLE IF NOT EXISTS account_credits (
  credit_id    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users (user_id) ON DELETE CASCADE,
  amount_minor INTEGER NOT NULL CHECK (amount_minor <> 0),
  currency     CHAR(3) NOT NULL,
  reason       TEXT NOT NULL,
  actor_email  TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_credits_user_idx ON account_credits (user_id, created_at DESC);

-- Chargebacks reported by Stripe (one row per Stripe dispute, updated as it changes).
CREATE TABLE IF NOT EXISTS payment_disputes (
  dispute_id        TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  order_id          UUID,
  payment_intent_id TEXT,
  amount_minor      INTEGER NOT NULL,
  currency          CHAR(3) NOT NULL,
  reason            TEXT,
  status            TEXT NOT NULL,
  evidence_due_by   TIMESTAMPTZ,
  opened_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_disputes_status_idx ON payment_disputes (status, opened_at DESC);
