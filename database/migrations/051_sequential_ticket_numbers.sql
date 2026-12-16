CREATE SEQUENCE IF NOT EXISTS support_ticket_number_seq START WITH 1001 INCREMENT BY 1;

DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT ticket_id
    FROM support_tickets
    WHERE reference !~ '^#[0-9]+$'
    ORDER BY created_at ASC, ticket_id ASC
  LOOP
    UPDATE support_tickets
    SET reference = '#' || nextval('support_ticket_number_seq')::text
    WHERE ticket_id = rec.ticket_id;
  END LOOP;
END $$;
