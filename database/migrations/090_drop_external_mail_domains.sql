-- Retire the "Own domains" / external-domain email feature.
-- ZoikoDomains now provides email only for domains registered with ZoikoDomains; customers whose
-- domain is registered elsewhere use Zoiko Mail directly. The ownership-claim table and the
-- Openprovider-panel activation code column are no longer written or read.
DROP TABLE IF EXISTS mail_domain_claims;
ALTER TABLE mail_domains DROP COLUMN IF EXISTS verification_code;
