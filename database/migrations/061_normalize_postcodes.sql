-- One-time cleanup: write saved postcodes in their official form, as registries require
-- (e.g. GB "BR29RN" -> "BR2 9RN"). New saves are normalized by the app.
UPDATE users
SET postal_code = regexp_replace(upper(regexp_replace(postal_code, '\s', '', 'g')), '^(.+)(...)$', '\1 \2')
WHERE upper(country) IN ('GB', 'IM', 'JE', 'GG')
  AND upper(regexp_replace(postal_code, '\s', '', 'g')) ~ '^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$';

UPDATE users
SET postal_code = regexp_replace(upper(regexp_replace(postal_code, '\s', '', 'g')), '^(...)(...)$', '\1 \2')
WHERE upper(country) = 'CA'
  AND upper(regexp_replace(postal_code, '\s', '', 'g')) ~ '^[A-Z][0-9][A-Z][0-9][A-Z][0-9]$';

UPDATE users
SET postal_code = regexp_replace(upper(regexp_replace(postal_code, '\s', '', 'g')), '^([0-9]{4})([A-Z]{2})$', '\1 \2')
WHERE upper(country) = 'NL'
  AND upper(regexp_replace(postal_code, '\s', '', 'g')) ~ '^[0-9]{4}[A-Z]{2}$';
