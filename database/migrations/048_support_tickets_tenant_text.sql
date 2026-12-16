ALTER TABLE support_tickets
  ALTER COLUMN tenant_id TYPE TEXT USING tenant_id::text;
