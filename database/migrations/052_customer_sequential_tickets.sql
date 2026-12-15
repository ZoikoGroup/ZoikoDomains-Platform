DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT
      ticket_id,
      tenant_id,
      ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY created_at ASC, ticket_id ASC) AS seq
    FROM support_tickets
  LOOP
    UPDATE support_tickets
    SET reference = '#' || rec.tenant_id || '-' || rec.seq::text
    WHERE ticket_id = rec.ticket_id;
  END LOOP;
END $$;
