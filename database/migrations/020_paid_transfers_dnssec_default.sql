-- 1. Inbound transfers are paid orders: quotes can be TRANSFER.
ALTER TABLE quotes DROP CONSTRAINT IF EXISTS quotes_operation_check;
ALTER TABLE quotes ADD CONSTRAINT quotes_operation_check CHECK (operation IN ('REGISTER', 'RENEW', 'ADDON', 'TRANSFER'));

-- 2. New domains are registered without DNSSEC at the registrar (registration never enables
--    it). The old default of true showed DNSSEC as on when it was off. Existing rows are
--    corrected from the registrar's live state when the domain is opened.
ALTER TABLE domains ALTER COLUMN dnssec_enabled SET DEFAULT false;
