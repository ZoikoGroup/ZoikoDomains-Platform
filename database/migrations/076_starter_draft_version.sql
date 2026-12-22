-- Starter websites: a counter that goes up on every change to the draft. A save made from an
-- out-of-date editor (a second tab or device) is refused instead of silently replacing newer edits.
ALTER TABLE domain_starter_pages
  ADD COLUMN IF NOT EXISTS draft_version integer NOT NULL DEFAULT 1;
