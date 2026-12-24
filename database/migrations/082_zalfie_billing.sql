-- Zalfie paid plans: charges, and invoices for them (ZD-ZAL-COM-001, ZC-02 / ZC-05).
-- A charge is one payment attempt for a plan: the first purchase, a renewal, or a plan change.
-- The price is frozen in plan_snapshot at the moment the customer agreed, so a later price change never alters it.
-- Rollback: ALTER TABLE invoices DROP CONSTRAINT invoices_one_source_chk;
--           (delete any invoices with zalfie_charge_id set), DROP INDEX invoices_zalfie_charge_kind_idx,
--           ALTER TABLE invoices DROP COLUMN zalfie_charge_id, restore the two-way check, DROP TABLE zalfie_charges,
--           and drop the four new zalfie_entitlements columns.

CREATE TABLE IF NOT EXISTS zalfie_charges (
  charge_id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            text NOT NULL,
  domain_id            uuid NOT NULL REFERENCES domains (domain_id),
  kind                 text NOT NULL CHECK (kind IN ('PURCHASE', 'RENEWAL', 'CHANGE')),
  plan_sku             text NOT NULL CHECK (plan_sku IN ('site', 'business', 'commerce', 'agency', 'app')),
  plan_version         integer NOT NULL,
  term                 text NOT NULL CHECK (term IN ('monthly', 'annual')),
  plan_snapshot        jsonb NOT NULL,
  period_start         timestamptz NOT NULL,
  period_end           timestamptz NOT NULL,
  subtotal_minor       bigint NOT NULL CHECK (subtotal_minor >= 0),
  tax_minor            bigint NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  currency             char(3) NOT NULL,
  -- For a plan change: what the unused part of the old plan was worth, taken off the new price.
  proration_credit_minor bigint NOT NULL DEFAULT 0 CHECK (proration_credit_minor >= 0),
  -- UNKNOWN means we could not tell whether the card was charged. It is looked up before anything is retried.
  status               text NOT NULL CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'UNKNOWN', 'VOID', 'REFUNDED')),
  payment_intent_id    text,
  failure_reason       text,
  -- One checkout, however many times the request is sent.
  idempotency_key      text NOT NULL,
  -- When the customer agreed to the price and renewal terms.
  consent_at           timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  paid_at              timestamptz,
  refunded_at          timestamptz,
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS zalfie_charges_domain_idx ON zalfie_charges (tenant_id, domain_id, created_at);
CREATE INDEX IF NOT EXISTS zalfie_charges_open_idx ON zalfie_charges (status, created_at) WHERE status IN ('PENDING', 'UNKNOWN');

-- Invoices: a third possible source, sharing the same gap-free numbering.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS zalfie_charge_id uuid REFERENCES zalfie_charges (charge_id);
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_one_source_chk;
ALTER TABLE invoices ADD CONSTRAINT invoices_one_source_chk CHECK (num_nonnulls(order_id, mail_charge_id, zalfie_charge_id) = 1);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_zalfie_charge_kind_idx ON invoices (zalfie_charge_id, kind) WHERE zalfie_charge_id IS NOT NULL;

-- Entitlements: a downgrade that takes effect at the end of the paid term, and the last renewal attempt.
ALTER TABLE zalfie_entitlements ADD COLUMN IF NOT EXISTS pending_plan_sku text;
ALTER TABLE zalfie_entitlements ADD COLUMN IF NOT EXISTS pending_plan_version integer;
ALTER TABLE zalfie_entitlements ADD COLUMN IF NOT EXISTS pending_term text;
ALTER TABLE zalfie_entitlements ADD COLUMN IF NOT EXISTS last_renewal_attempt_at timestamptz;
