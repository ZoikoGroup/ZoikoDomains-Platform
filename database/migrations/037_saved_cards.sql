-- Saved cards: the card each workspace wants used for automatic renewals.
-- Cards themselves live in Stripe (attached to the Stripe customer); we keep only the choice.
CREATE TABLE IF NOT EXISTS payment_preferences (
  tenant_id text PRIMARY KEY,
  default_payment_method_id text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
