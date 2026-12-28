-- Admin-set retail transfer price per TLD (USD minor).
-- When set, it is used as the transfer price for that TLD (never below our cost),
-- overriding the wholesale x margin default. Needed for registries that quote no
-- transfer fee (e.g. NASK .pl returns 0 for operation=transfer). NULL = automatic.
ALTER TABLE tld_pricing_rules
  ADD COLUMN IF NOT EXISTS transfer_price_minor integer;
