-- Make every admin's role explicit.
-- The application treats an admin row with admin_role IS NULL as super_admin (effectiveAdminRole
-- fallback). That is intended legacy-compat, but it leaves the privilege implicit: a null row cannot
-- be told apart from a deliberate super_admin, and any future accidental null would silently be full
-- super_admin. Backfill existing null-role admins to an explicit super_admin so their privilege is
-- recorded in the row itself (no change to their effective access), removing the ambiguity.
UPDATE users
SET admin_role = 'super_admin', updated_at = now()
WHERE role = 'admin' AND admin_role IS NULL;
