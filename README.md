# Zoiko Domains

Domain-selling and DNS control platform for Zoiko Tech Inc., alongside Zoiko Mail and Zoiko Cloud.
Customers search, buy, renew, and transfer domains and manage DNS on our own control panel (`zoikodomains.com`).
Domains are sourced from a wholesale registrar through its API, and the platform is **registrar-neutral**.

## Status
- Monorepo (`frontend/`, `backend/`, `database/`, `shared/`). Workstream B architecture documents in `docs/` are **proposed**, awaiting Founder approval.
- Registrar: **Openprovider sandbox only** (the backend refuses to start against the production API).
- Payments: Stripe (test mode). Email: Resend.

## Tech stack
| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js (App Router) · React · TypeScript · Tailwind CSS | SSR storefront/SEO + fast dashboard; shares TypeScript contracts with backend |
| Backend | Node.js 20+ · Fastify · TypeScript · Zod | Fast, schema-first API, modular monolith |
| Database | PostgreSQL 16 | Unique/partial indexes and composite FKs enforce the documents' invariants |
| Tests | Vitest | Fast unit and API tests |

## Project structure
```
frontend/                     Next.js customer portal + admin console
backend/
  src/
    config.ts                 env validation + sandbox-only guard
    app.ts                    HTTP routes, RFC 9457 problem+json errors
    server.ts                 starts the API and the lifecycle job scheduler
    domain/                   money (minor units), domain name normalization (IDN)
    registrar/openprovider.ts Openprovider REST adapter
    registrar/fake.ts         synthetic adapter (tests, proves no lock-in)
    services/
      domain-service.ts       quotes, orders, registration, renewal, reconciliation
      domain-dns-service.ts   DNS, nameservers, DNSSEC, contacts, transfers, delete/restore
      lifecycle-jobs.ts       background jobs (see below)
      payment-service.ts      Stripe authorize -> capture/void, off-session renewals, webhooks
      auth-service.ts         signup/login, sessions, TOTP 2FA, step-up verification
      email-service.ts        transactional email (Resend)
      pricing-service.ts      admin TLD markup rules
    store/postgres.ts         PostgreSQL store
    store/memory.ts           in-memory store with the same rules (tests)
  tests/                      Vitest suites (no DB or network needed)
database/
  migrations/                 numbered SQL migrations (unique prefixes enforced)
  scripts/migrate.ts          migration runner
  scripts/promote-admin.ts    grant admin role to a user
  docker-compose.yml          local PostgreSQL 16 (port 5433, isolated project name)
shared/src/index.ts           shared DTOs & Zod schemas
docs/                         project documents, registrar notes
```

## Background lifecycle jobs
`backend/src/services/lifecycle-jobs.ts` runs every `JOBS_INTERVAL_SECONDS` (default 300) inside the API
process. A Postgres advisory lock makes sure only one instance runs a pass at a time. Each pass:

1. **Reconcile** registrations/renewals stuck in `SUBMITTING`/`UNKNOWN_OUTCOME` by reading the pinned registrar account, then capture or release the linked payment.
2. **Poll inbound transfers.** A transfer stays `PENDING_EXTERNAL` (the domain is not owned yet) until Openprovider reports it active, or it fails.
3. **Auto-renew** domains with auto-renew on, `AUTO_RENEW_LEAD_DAYS` before expiry:
   - Authorizes the customer's saved card off-session, renews at the registrar, then captures.
   - Retries at most 3 times, 24 h apart, and notifies the customer on failure.
   - The registrar's own auto-renew is always kept **off**, so Openprovider never bills our account for a renewal the customer didn't pay for.
4. **Expiry reminders** at 30/7/1/0 days, once per threshold. Auto-renew customers are only emailed if automatic renewal failed.
5. **Expiry sync:**
   - Picks up later expiry dates from the registrar.
   - Marks a domain `DELETED` when the registrar reports it deleted.
   - Marks a domain `EXPIRED` 30 days after expiry.

## Setup
1. `npm install`
2. Copy `.env.example` to `.env` and add your Openprovider **sandbox** credentials and Stripe **test** keys. Never commit `.env`.
3. Start Docker Desktop, then: `npm run db:up` and `npm run migrate`
4. Run frontend (`http://127.0.0.1:3001`): `npm run dev`
5. Run backend (`http://127.0.0.1:3000`): `npm run dev:backend`
6. For Stripe webhooks locally: `stripe listen --forward-to localhost:3000/v1/webhooks/stripe` and put the printed `whsec_...` in `STRIPE_WEBHOOK_SECRET`.

## Commands
| Command | What it does |
|---|---|
| `npm run dev` | Run Next.js frontend dev server on port 3001 |
| `npm run dev:backend` | Run Fastify backend API (+ lifecycle jobs) on port 3000 |
| `npm test` | Run backend tests (no DB or network needed) |
| `npm run typecheck` | TypeScript check across all workspaces |
| `npm run build` | Build workspaces |
| `npm run sandbox:smoke` | Availability -> register -> read back on the registrar sandbox |
| `npm run db:up` / `db:down` | Start / stop local PostgreSQL |
| `npm run migrate` | Apply database migrations |

## Not built yet
- **Zoiko iD single sign-on**, including Google/GitHub sign-in. Linking a social account is disabled until there is a real OAuth flow.
- **Charging for inbound transfers.** A transfer is not priced or charged through checkout yet.
- **Own DNS:** the hidden primary plus secondary DNS providers. DNS is currently served by the registrar.
- **Second registrar** (OpenSRS backup) and moving domains between registrars.
- **Billing:**
  - Refunds and disputes.
  - Tax/VAT handling.
- **Production:**
  - Live Openprovider account and white-label setup.
  - Deployment, monitoring and backups.
