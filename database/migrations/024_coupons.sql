-- Admin-managed coupon codes and order discount tracking.
CREATE TABLE IF NOT EXISTS coupons (
  coupon_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code               TEXT NOT NULL UNIQUE,
  discount_type      TEXT NOT NULL CHECK (discount_type IN ('PERCENT', 'FIXED')),
  discount_value     INTEGER NOT NULL CHECK (discount_value > 0),
  currency           TEXT,
  min_order_minor    INTEGER NOT NULL DEFAULT 0 CHECK (min_order_minor >= 0),
  max_redemptions    INTEGER CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  redemption_count   INTEGER NOT NULL DEFAULT 0 CHECK (redemption_count >= 0),
  expires_at         TIMESTAMPTZ,
  active             BOOLEAN NOT NULL DEFAULT true,
  created_by_user_id UUID REFERENCES users (user_id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS coupons_code_idx ON coupons (upper(code));

ALTER TABLE orders ADD COLUMN IF NOT EXISTS coupon_code TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_minor INTEGER NOT NULL DEFAULT 0;
