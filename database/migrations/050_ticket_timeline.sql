ALTER TABLE support_tickets
  ADD COLUMN IF NOT EXISTS timeline JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE abuse_reports
  ADD COLUMN IF NOT EXISTS timeline JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE support_tickets
SET timeline = jsonb_build_array(
  jsonb_build_object(
    'status', 'OPEN',
    'label', 'Ticket raised',
    'timestamp', created_at
  )
) || CASE
  WHEN status <> 'OPEN' THEN jsonb_build_array(
    jsonb_build_object(
      'status', status,
      'label', CASE status WHEN 'IN_PROGRESS' THEN 'Review started' WHEN 'RESOLVED' THEN 'Resolved' ELSE status END,
      'note', admin_note,
      'timestamp', now()
    )
  )
  ELSE '[]'::jsonb
END
WHERE jsonb_array_length(timeline) = 0;

UPDATE abuse_reports
SET timeline = jsonb_build_array(
  jsonb_build_object(
    'status', 'OPEN',
    'label', 'Report raised',
    'timestamp', created_at
  )
) || CASE
  WHEN status <> 'OPEN' THEN jsonb_build_array(
    jsonb_build_object(
      'status', status,
      'label', CASE status WHEN 'IN_PROGRESS' THEN 'Review started' WHEN 'ACTIONED' THEN 'Actioned' WHEN 'REJECTED' THEN 'Rejected' ELSE status END,
      'note', admin_note,
      'timestamp', updated_at
    )
  )
  ELSE '[]'::jsonb
END
WHERE jsonb_array_length(timeline) = 0;
