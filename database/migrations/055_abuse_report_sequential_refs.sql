-- Abuse report references become "#<customer id>-<n>" (same style as support tickets), numbered 1, 2, 3...
-- per customer and shared with that customer's tickets. Reports from people who are not customers
-- are numbered "#ABU-<n>". Reports are matched to a customer by the reporter's email address.
DO $$
DECLARE
  rec RECORD;
  tenant TEXT;
  next_seq INT;
BEGIN
  FOR rec IN
    SELECT report_id, reporter_email
    FROM abuse_reports
    WHERE reference !~ '^#.+-[0-9]+$'
    ORDER BY created_at ASC, report_id ASC
  LOOP
    SELECT u.tenant_id INTO tenant FROM users u WHERE lower(u.email) = lower(rec.reporter_email) LIMIT 1;
    tenant := COALESCE(tenant, 'ABU');

    SELECT COALESCE(MAX(n), 0) + 1 INTO next_seq FROM (
      SELECT (substring(reference from '-([0-9]+)$'))::int AS n FROM support_tickets WHERE tenant_id = tenant
      UNION ALL
      SELECT (substring(reference from '-([0-9]+)$'))::int FROM abuse_reports
       WHERE starts_with(reference, '#' || tenant || '-')
         AND substring(reference from length(tenant) + 3) ~ '^[0-9]+$'
    ) s;

    UPDATE abuse_reports SET reference = '#' || tenant || '-' || next_seq::text WHERE report_id = rec.report_id;
  END LOOP;
END $$;
