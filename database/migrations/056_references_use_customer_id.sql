-- Support tickets and abuse reports are referenced as "#<customer id>-<n>" using the customer's 8-digit
-- customer id (not the internal tenant id), numbered 1, 2, 3... per customer in the order they were raised.
-- Abuse reports from people who are not customers are numbered "#ABU-<n>".

-- Step 1: park every reference on a unique temporary value so renumbering cannot collide.
UPDATE support_tickets SET reference = 'tmp-' || ticket_id::text;
UPDATE abuse_reports SET reference = 'tmp-' || report_id::text;

-- Step 2: number each customer's tickets and reports together, oldest first.
WITH items AS (
  SELECT 'ticket' AS kind, t.ticket_id AS id, COALESCE(u.customer_id, t.tenant_id) AS cid, t.created_at
  FROM support_tickets t
  LEFT JOIN users u ON u.user_id = t.user_id
  UNION ALL
  SELECT 'abuse', a.report_id, COALESCE((SELECT u.customer_id FROM users u WHERE lower(u.email) = lower(a.reporter_email) LIMIT 1), 'ABU'), a.created_at
  FROM abuse_reports a
),
numbered AS (
  SELECT kind, id, cid, ROW_NUMBER() OVER (PARTITION BY cid ORDER BY created_at ASC, id ASC) AS n
  FROM items
)
UPDATE support_tickets t
SET reference = '#' || n.cid || '-' || n.n::text
FROM numbered n
WHERE n.kind = 'ticket' AND n.id = t.ticket_id;

WITH items AS (
  SELECT 'ticket' AS kind, t.ticket_id AS id, COALESCE(u.customer_id, t.tenant_id) AS cid, t.created_at
  FROM support_tickets t
  LEFT JOIN users u ON u.user_id = t.user_id
  UNION ALL
  SELECT 'abuse', a.report_id, COALESCE((SELECT u.customer_id FROM users u WHERE lower(u.email) = lower(a.reporter_email) LIMIT 1), 'ABU'), a.created_at
  FROM abuse_reports a
),
numbered AS (
  SELECT kind, id, cid, ROW_NUMBER() OVER (PARTITION BY cid ORDER BY created_at ASC, id ASC) AS n
  FROM items
)
UPDATE abuse_reports a
SET reference = '#' || n.cid || '-' || n.n::text
FROM numbered n
WHERE n.kind = 'abuse' AND n.id = a.report_id;
