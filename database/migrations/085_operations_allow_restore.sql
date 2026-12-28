-- Allow a 'restore' operation action so paid redemption/RGP restores are recorded like
-- registrations, renewals and transfers (previously the CHECK only permitted the first three).
-- Paid restore charges the customer via a RESTORE quote/order before the registrar restore,
-- so the reseller balance is no longer silently debited.
ALTER TABLE operations DROP CONSTRAINT IF EXISTS operations_action_check;
ALTER TABLE operations
  ADD CONSTRAINT operations_action_check CHECK (action IN ('register', 'renew', 'transfer', 'restore'));

-- Quotes/orders must accept the RESTORE operation (orderType is derived from quotes.operation).
ALTER TABLE quotes DROP CONSTRAINT IF EXISTS quotes_operation_check;
ALTER TABLE quotes
  ADD CONSTRAINT quotes_operation_check CHECK (operation IN ('REGISTER', 'RENEW', 'ADDON', 'TRANSFER', 'RESTORE'));
