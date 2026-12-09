-- Smart intro offers: a low first-year price for a TLD that only applies when the
-- customer commits to a term long enough that the whole upfront charge stays above cost.
CREATE TABLE IF NOT EXISTS intro_offers (
  tld text PRIMARY KEY,
  first_year_minor integer NOT NULL CHECK (first_year_minor >= 0),
  currency char(3) NOT NULL DEFAULT 'USD',
  min_years integer NOT NULL DEFAULT 1 CHECK (min_years BETWEEN 1 AND 10),
  new_customers_only boolean NOT NULL DEFAULT true,
  starts_at timestamptz,
  ends_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE quotes ADD COLUMN IF NOT EXISTS intro jsonb;

-- One intro redemption per workspace per TLD is checked against consumed quotes.
CREATE INDEX IF NOT EXISTS quotes_intro_redeemed_idx
  ON quotes (tenant_id, tld)
  WHERE consumed_at IS NOT NULL AND intro IS NOT NULL;
