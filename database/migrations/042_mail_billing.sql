-- Zoiko Mail recurring billing: charges, renewals and the failed-payment sequence
-- (7 days past due -> mailboxes suspended for 30 days -> deleted).

ALTER TABLE mail_subscriptions
  ADD COLUMN IF NOT EXISTS past_due_since          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspended_at            TIMESTAMPTZ,
  -- Seat reduction requested by the customer, applied at the next renewal.
  ADD COLUMN IF NOT EXISTS pending_seats           INTEGER CHECK (pending_seats IS NULL OR pending_seats >= 0),
  ADD COLUMN IF NOT EXISTS last_renewal_attempt_at TIMESTAMPTZ;

-- Distinguishes billing suspensions (lifted automatically on payment) from ones the customer chose.
ALTER TABLE mailboxes
  ADD COLUMN IF NOT EXISTS suspended_by_billing BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS mail_charges (
  charge_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          TEXT NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('PURCHASE', 'SEATS_ADD', 'RENEWAL')),
  plan_code          TEXT NOT NULL REFERENCES mail_plans (code),
  billing_interval   TEXT NOT NULL CHECK (billing_interval IN ('MONTH', 'YEAR')),
  -- Seats after this charge is applied; seats_charged = seats paid for by this charge.
  seats              INTEGER NOT NULL CHECK (seats > 0),
  seats_charged      INTEGER NOT NULL CHECK (seats_charged > 0),
  period_end         TIMESTAMPTZ NOT NULL,
  subtotal_minor     INTEGER NOT NULL CHECK (subtotal_minor >= 0),
  tax_minor          INTEGER NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  currency           CHAR(3) NOT NULL,
  status             TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'VOID')),
  payment_intent_id  TEXT UNIQUE,
  failure_reason     TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at            TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS mail_charges_tenant_idx ON mail_charges (tenant_id, created_at DESC);
