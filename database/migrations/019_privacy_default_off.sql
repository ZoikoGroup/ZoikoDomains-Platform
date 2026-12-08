-- New domains are registered WITHOUT WHOIS privacy (registration never enables it at the
-- registrar); privacy is on only when the customer picks the add-on or toggles it. The old
-- default of true made the portal show privacy for domains where it was off, including
-- domain endings whose registry forbids it (.us, .ca, .eu, .in, ...).
-- Existing rows are corrected from the registrar's live state when the domain is opened.
ALTER TABLE domains ALTER COLUMN privacy_enabled SET DEFAULT false;
