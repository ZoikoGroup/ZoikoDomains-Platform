-- SSL certificates are no longer sold (Zoiko Domains does not host sites, so it cannot install
-- them). WHOIS privacy remains the only add-on; Zoiko Mail is announced in the UI as coming soon.
--
-- Only sandbox/test SSL add-on lines exist (no real charges), so they are removed together with
-- the SSL pricing rules. The historical domain_ssl_certs table is left untouched.
DELETE FROM order_addons WHERE category = 'SSL';
DELETE FROM addon_pricing_rules WHERE category = 'SSL';

-- Registrar price sync (017) existed only for SSL.
ALTER TABLE addon_pricing_rules
  DROP COLUMN IF EXISTS wholesale_source,
  DROP COLUMN IF EXISTS wholesale_synced_at;
