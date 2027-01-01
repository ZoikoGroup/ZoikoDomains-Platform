-- ZD mailbox plans: add the monthly AI (Alet) credit allowance per mailbox, and seed the
-- storage-tier catalogue (10 -> 50 GB slider) at prices mirroring Zoiko Mail retail.
-- Credits are a fixed bundle per tier; 0 = no AI assistant on that tier.

ALTER TABLE mail_plans
  ADD COLUMN IF NOT EXISTS monthly_credits INTEGER NOT NULL DEFAULT 0 CHECK (monthly_credits >= 0);

-- Retail prices mirror Zoiko Mail (USD). price_*_minor are cents; annual = monthly x 12 x 0.8.
-- wholesale_month_minor is a placeholder ($0.70) until the ZM partner/wholesale rate is agreed;
-- admins can edit every value in the ZD admin panel (Email plans).
INSERT INTO mail_plans
  (code, name, storage_gb, monthly_credits, price_month_minor, price_year_minor, wholesale_month_minor, currency, active, sort_order)
VALUES
  ('starter',      'Starter Email',      10, 0,     320,  3840,  70, 'USD', true, 1),
  ('professional', 'Professional Email', 20, 500,   640,  7680,  70, 'USD', true, 2),
  ('team',         'Team Email',         30, 1000,  1200, 14400, 70, 'USD', true, 3),
  ('business',     'Business Email',     50, 2000,  2000, 24000, 70, 'USD', true, 4)
ON CONFLICT (code) DO UPDATE SET
  name              = EXCLUDED.name,
  storage_gb        = EXCLUDED.storage_gb,
  monthly_credits   = EXCLUDED.monthly_credits,
  price_month_minor = EXCLUDED.price_month_minor,
  price_year_minor  = EXCLUDED.price_year_minor,
  sort_order        = EXCLUDED.sort_order,
  active            = EXCLUDED.active;
