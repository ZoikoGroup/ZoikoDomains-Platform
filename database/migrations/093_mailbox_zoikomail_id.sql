-- Link a ZoikoDomains mailbox to its mailbox in the standalone Zoiko Mail product.
-- Nullable: only set once a mailbox has been provisioned through the Zoiko Mail API.
-- "Open webmail" uses it to mint a single-use SSO ticket against Zoiko Mail when the
-- ZOIKOMAIL_SSO integration is enabled; mailboxes without it keep the built-in webmail.
ALTER TABLE mailboxes ADD COLUMN IF NOT EXISTS zoikomail_mailbox_id TEXT;
