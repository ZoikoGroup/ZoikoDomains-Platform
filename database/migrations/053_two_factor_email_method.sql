DO $$
DECLARE
  cname TEXT;
BEGIN
  SELECT conname INTO cname
  FROM pg_constraint
  WHERE conrelid = 'users'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%two_factor_method%';

  IF cname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE users DROP CONSTRAINT %I', cname);
  END IF;
END $$;

ALTER TABLE users
  ADD CONSTRAINT users_two_factor_method_check
  CHECK (two_factor_method IN ('authenticator', 'email', 'sms'));

UPDATE users SET two_factor_method = 'email' WHERE two_factor_method = 'sms';
