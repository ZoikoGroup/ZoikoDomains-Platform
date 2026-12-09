-- Registry eligibility answers for TLDs with special rules (.us nexus/purpose,
-- .ca legal type, .eu citizenship), collected in the cart before payment.
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS registry_data jsonb;
