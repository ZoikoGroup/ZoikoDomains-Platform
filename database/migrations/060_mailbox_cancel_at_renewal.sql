-- Per-mailbox cancellation: the mailbox keeps working until the plan renews, then it is deleted and not charged for.
ALTER TABLE mailboxes ADD COLUMN IF NOT EXISTS cancel_at_renewal BOOLEAN NOT NULL DEFAULT false;
