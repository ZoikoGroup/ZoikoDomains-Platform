-- Keep TTLs exactly as the DNS provider has them (1 second to 7 days) instead of forcing them into
-- 60-86400 on import, which silently changed live TTLs on the next edit. Customers still pick 60-86400.
ALTER TABLE dns_records DROP CONSTRAINT IF EXISTS dns_records_ttl_check;
ALTER TABLE dns_records ADD CONSTRAINT dns_records_ttl_check CHECK (ttl BETWEEN 1 AND 604800);
