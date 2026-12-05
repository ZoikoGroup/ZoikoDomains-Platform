-- Assign a short, unique 8-digit numeric customer_id to every user.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS customer_id TEXT;

DO $$
DECLARE
  rec RECORD;
  candidate TEXT;
BEGIN
  FOR rec IN SELECT user_id FROM users WHERE customer_id IS NULL LOOP
    LOOP
      candidate := lpad((floor(random() * 90000000) + 10000000)::bigint::text, 8, '0');
      EXIT WHEN NOT EXISTS (SELECT 1 FROM users WHERE customer_id = candidate);
    END LOOP;
    UPDATE users SET customer_id = candidate WHERE user_id = rec.user_id;
  END LOOP;
END $$;

ALTER TABLE users
  ALTER COLUMN customer_id SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS users_customer_id_unique ON users (customer_id);
