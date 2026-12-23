-- Zalfie entitlements and free trials (ZD-ZAL-COM-001, ZC-01 / ZC-05).
-- An entitlement says which paid plan (or grandfathered free site) a domain holds.
-- A trial is the free private preview. DECISION: one trial per DOMAIN NAME (not per account).
-- The trial is keyed on the name, so deleting and re-adding the domain, or moving it to another
-- account, never gives a second trial. (The memo said one per account; this is a recorded deviation.)
-- Rollback: DROP TABLE zalfie_trials, zalfie_entitlements;

CREATE TABLE IF NOT EXISTS zalfie_entitlements (
  entitlement_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             text NOT NULL,
  domain_id             uuid NOT NULL REFERENCES domains (domain_id),
  plan_sku              text NOT NULL CHECK (plan_sku IN ('preview', 'site', 'business', 'commerce', 'agency', 'app')),
  plan_version          integer NOT NULL DEFAULT 1,
  term                  text NOT NULL CHECK (term IN ('none', 'monthly', 'annual')),
  status                text NOT NULL CHECK (status IN ('active', 'grace', 'lapsed', 'cancelled')),
  -- 'legacy_free' = sites that were published before charging existed; they keep working.
  source                text NOT NULL CHECK (source IN ('purchase', 'bundle', 'legacy_free')),
  bundle_sku            text,
  period_start          timestamptz,
  period_end            timestamptz,
  grace_until           timestamptz,
  next_credit_refresh_at timestamptz,
  cancel_at_period_end  boolean NOT NULL DEFAULT false,
  -- How long a lapsed or cancelled customer can still export their site.
  export_until          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  -- One current entitlement per domain. A plan change updates this row.
  UNIQUE (domain_id)
);
CREATE INDEX IF NOT EXISTS zalfie_entitlements_tenant_idx ON zalfie_entitlements (tenant_id);
CREATE INDEX IF NOT EXISTS zalfie_entitlements_period_idx ON zalfie_entitlements (status, period_end);

CREATE TABLE IF NOT EXISTS zalfie_trials (
  trial_id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Lower-case ASCII domain name. Unique, so a name can only ever have one trial.
  domain_name           text NOT NULL UNIQUE,
  -- Kept for reference only. Deliberately no foreign key: a trial outlives the domain record.
  domain_id             uuid,
  tenant_id             text NOT NULL,
  started_at            timestamptz NOT NULL DEFAULT now(),
  expires_at            timestamptz NOT NULL,
  refinements_used      integer NOT NULL DEFAULT 0 CHECK (refinements_used >= 0),
  internal_cost_micros  bigint NOT NULL DEFAULT 0 CHECK (internal_cost_micros >= 0),
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zalfie_trials_tenant_idx ON zalfie_trials (tenant_id);
CREATE INDEX IF NOT EXISTS zalfie_trials_expiry_idx ON zalfie_trials (expires_at);

-- Grandfather every website that is already published: it keeps working with no end date.
-- Safe to re-run; it only adds domains that have no entitlement yet.
DO $$
DECLARE
  affected integer;
BEGIN
  INSERT INTO zalfie_entitlements (tenant_id, domain_id, plan_sku, plan_version, term, status, source)
  SELECT p.tenant_id, p.domain_id, 'site', 1, 'none', 'active', 'legacy_free'
  FROM domain_starter_pages p
  JOIN domains d ON d.domain_id = p.domain_id
  WHERE p.published IS NOT NULL
  ON CONFLICT (domain_id) DO NOTHING;
  GET DIAGNOSTICS affected = ROW_COUNT;
  RAISE NOTICE 'Zalfie: % existing published website(s) marked legacy_free', affected;
END $$;
