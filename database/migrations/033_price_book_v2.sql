INSERT INTO tld_pricing_rules (tld, commission_bps, min_margin_minor, rounding_mode, active)
VALUES
  ('.com', 4500, 350, 'EXACT', true),
  ('.net', 3500, 300, 'EXACT', true),
  ('.org', 3500, 300, 'EXACT', true),
  ('.io', 3000, 500, 'EXACT', true),
  ('.co', 3000, 400, 'EXACT', true),
  ('.ai', 2500, 1000, 'EXACT', true),
  ('.in', 3500, 250, 'EXACT', true),
  ('.co.uk', 5000, 300, 'CEIL_99', true),
  ('.uk', 5000, 300, 'CEIL_99', true),
  ('.org.uk', 5000, 300, 'CEIL_99', true),
  ('.me.uk', 5000, 300, 'CEIL_99', true),
  ('.app', 3500, 250, 'CEIL_99', true),
  ('.dev', 3500, 250, 'CEIL_99', true),
  ('.xyz', 3500, 250, 'CEIL_99', true),
  ('.tech', 3500, 250, 'CEIL_99', true),
  ('.store', 3500, 250, 'CEIL_99', true),
  ('.shop', 3500, 250, 'CEIL_99', true),
  ('.online', 3500, 250, 'CEIL_99', true),
  ('.cloud', 3500, 250, 'CEIL_99', true),
  ('.me', 3500, 250, 'CEIL_99', true),
  ('.info', 3500, 250, 'CEIL_99', true)
ON CONFLICT (tld) DO NOTHING;
