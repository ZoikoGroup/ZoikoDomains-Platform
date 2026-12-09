-- Per-customer upstream registrar contact handle for white-labeled domain registrations & transfers.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS registrar_contact_handle TEXT;
