-- Optional maximum discount cap (in minor units) for percentage coupons (e.g. 20% off up to $100).
ALTER TABLE coupons
  ADD COLUMN IF NOT EXISTS max_discount_minor INTEGER
  CHECK (max_discount_minor IS NULL OR max_discount_minor > 0);
