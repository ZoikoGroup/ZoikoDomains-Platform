-- Display currency follows the customer's country. Accounts still on the original USD
-- default get their country's currency; any other currency was chosen deliberately and is kept.
-- Mapping mirrors currencyForCountry() in shared/src/index.ts.
UPDATE users
SET default_currency = CASE
    WHEN upper(country) IN ('AT','BE','HR','CY','EE','FI','FR','DE','GR','IE','IT','LV','LT','LU','MT','NL','PT','SK','SI','ES',
                            'AD','MC','SM','VA','ME','XK','GF','GP','MQ','YT','RE','BL','MF','PM','AX') THEN 'EUR'
    WHEN upper(country) IN ('GB','IM','JE','GG') THEN 'GBP'
    WHEN upper(country) = 'IN' THEN 'INR'
    WHEN upper(country) = 'CA' THEN 'CAD'
    WHEN upper(country) IN ('AU','NF','CX','CC') THEN 'AUD'
    ELSE 'USD'
  END,
  updated_at = now()
WHERE coalesce(default_currency, 'USD') = 'USD'
  AND country IS NOT NULL;
