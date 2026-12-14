-- Zoiko Mail: a recovery email is saved only after the code sent to it is entered.
CREATE TABLE IF NOT EXISTS mailbox_recovery_pending (
  mailbox_id   UUID PRIMARY KEY REFERENCES mailboxes(mailbox_id) ON DELETE CASCADE,
  email        TEXT NOT NULL,
  code_hash    TEXT NOT NULL,
  expires_at   TIMESTAMPTZ NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
