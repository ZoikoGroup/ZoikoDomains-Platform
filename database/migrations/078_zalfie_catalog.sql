-- Zalfie plan catalog (ZD-ZAL-COM-001, ZC-01). Prices, credits and limits live here, never in code.
-- A plan row is one version of one plan for one market, currency and term. Rows start as 'draft';
-- only an approved row ('approved' / 'active') whose dates cover today can ever be sold.
-- Rollback: DROP TABLE zalfie_packs, zalfie_credit_costs, zalfie_plan_audit, zalfie_plans;

CREATE TABLE IF NOT EXISTS zalfie_plans (
  plan_id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku                 text NOT NULL CHECK (sku IN ('preview', 'site', 'business', 'commerce', 'agency', 'app')),
  version             integer NOT NULL CHECK (version >= 1),
  market              text NOT NULL DEFAULT 'US',
  currency            char(3) NOT NULL DEFAULT 'USD',
  term                text NOT NULL CHECK (term IN ('none', 'monthly', 'annual')),
  -- Charged per billing period, in minor units (cents). For an annual term this is the full yearly total.
  price_minor         bigint NOT NULL CHECK (price_minor >= 0),
  -- The same price shown per month, for display only ("$11.99/month billed annually").
  monthly_equivalent_minor bigint NOT NULL CHECK (monthly_equivalent_minor >= 0),
  tax_class           text NOT NULL DEFAULT 'digital_service',
  -- Release gate from the memo: R2 (launch) .. R5. Plans on a closed gate cannot be bought.
  release_gate        text NOT NULL CHECK (release_gate IN ('R2', 'R3', 'R4', 'R5')),
  units_per_month     integer NOT NULL DEFAULT 0 CHECK (units_per_month >= 0),
  setup_generations   integer NOT NULL DEFAULT 0 CHECK (setup_generations >= 0),
  site_limit          integer NOT NULL DEFAULT 0 CHECK (site_limit >= 0),
  -- Certified hosting quotas (page views, storage ...). Placeholders until SRE supplies numbers.
  hosting_quota       jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- What the plan includes, for the pricing page.
  features            jsonb NOT NULL DEFAULT '[]'::jsonb,
  status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'active', 'retired')),
  effective_from      timestamptz,
  effective_to        timestamptz,
  approved_by         text,
  approved_at         timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sku, version, market, currency, term)
);
CREATE INDEX IF NOT EXISTS zalfie_plans_sellable_idx ON zalfie_plans (market, currency, status);

-- Change history: who changed which plan, when, with a before and after snapshot.
CREATE TABLE IF NOT EXISTS zalfie_plan_audit (
  audit_id    bigserial PRIMARY KEY,
  plan_id     uuid NOT NULL,
  actor       text NOT NULL,
  action      text NOT NULL,
  before_json jsonb,
  after_json  jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zalfie_plan_audit_plan_idx ON zalfie_plan_audit (plan_id, created_at);

-- How many credits each kind of AI action costs. Data, so it can be recalibrated without a release.
CREATE TABLE IF NOT EXISTS zalfie_credit_costs (
  action       text PRIMARY KEY,
  units        integer NOT NULL CHECK (units >= 0),
  description  text NOT NULL DEFAULT '',
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'retired')),
  updated_by   text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Optional top-up packs. Every row is only a proposal until Finance and Legal approve it.
CREATE TABLE IF NOT EXISTS zalfie_packs (
  pack_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text NOT NULL,
  market         text NOT NULL DEFAULT 'US',
  currency       char(3) NOT NULL DEFAULT 'USD',
  units          integer NOT NULL CHECK (units > 0),
  price_minor    bigint NOT NULL CHECK (price_minor >= 0),
  validity_months integer NOT NULL DEFAULT 12 CHECK (validity_months > 0),
  status         text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'active', 'retired')),
  updated_by     text,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (code, market, currency)
);
