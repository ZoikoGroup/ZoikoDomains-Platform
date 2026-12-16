ALTER TABLE support_tickets
  ADD COLUMN IF NOT EXISTS admin_note TEXT;
