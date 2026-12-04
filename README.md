# Zoiko Domains

Domain-selling and DNS control platform for Zoiko Tech Inc., alongside Zoiko Mail and Zoiko Cloud.
Customers search, buy, renew, and transfer domains and manage DNS on our own control panel (`zoikodomains.com`).
Domains are sourced from a wholesale registrar through its API, and the platform is **registrar-neutral**.

## Status
- Prototype monorepo (`frontend/`, `backend/`, `database/`, `shared/`). All Workstream B architecture documents in `docs/` are **proposed**, awaiting Founder approval.
- Registrar: Name.com **sandbox only** (the backend refuses to start against production).

## Tech stack
| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js (App Router) · React · TypeScript · Tailwind CSS | SSR storefront/SEO + fast dashboard; shares TypeScript contracts with backend |
| Backend | Node.js 20+ · Fastify · TypeScript · Zod | Fast, schema-first API, modular monolith |
| Database | PostgreSQL 16 | Unique/partial indexes and composite FKs enforce the documents' invariants |
| Tests | Vitest | Fast unit and API tests |

## Project structure
```
frontend/                   Next.js web app (light theme, Zoiko iD-ready auth boundary)
backend/
  src/
    config.ts               env validation + sandbox-only guard
    app.ts                  HTTP routes, RFC 9457 problem+json errors
    server.ts               starts the API
    domain/money.ts         money in minor units (cents)
    domain/names.ts         domain name normalization (A-label / U-label)
    registrar/types.ts      registrar-neutral adapter interface
    registrar/namecom.ts    Name.com Core API adapter
    registrar/fake.ts       synthetic second adapter (tests, no lock-in)
    services/domain-service.ts  safe registration flow + reconciliation
    store/postgres.ts       PostgreSQL store
    store/memory.ts         in-memory store with the same rules (tests)
    db/pool.ts              PostgreSQL pool
  scripts/sandbox-smoke.ts  live check against the Name.com sandbox
  tests/                    25 tests (fake registrar, no DB needed)
database/
  migrations/001_init.sql   schema: accounts, domains, sponsorship history, operations
  seeds/                    dev/sandbox seed scripts
  scripts/migrate.ts        SQL migration runner
  docker-compose.yml        local PostgreSQL 16 container
shared/
  src/index.ts              shared TypeScript DTOs & Zod schemas
docs/                       project documents & Workstream B amendments
```

## Setup
1. `npm install`
2. Copy `.env.example` to `.env` and add your **Name.com test token**. Never commit `.env`.
3. Start Docker Desktop, then: `npm run db:up` and `npm run migrate`
4. Run frontend (`http://127.0.0.1:3001`): `npm run dev`
5. Run backend (`http://127.0.0.1:3000`): `npm run dev:backend`

## Commands
| Command | What it does |
|---|---|
| `npm run dev` | Run Next.js frontend dev server on port 3001 |
| `npm run dev:backend` | Run Fastify backend API on port 3000 |
| `npm test` | Run backend tests (no DB or network needed) |
| `npm run typecheck` | TypeScript check across all workspaces (`frontend`, `backend`, `database`, `shared`) |
| `npm run build` | Build workspaces |
| `npm run sandbox:smoke` | Availability → register → read back on the Name.com sandbox |
| `npm run db:up` / `db:down` | Start / stop local PostgreSQL |
| `npm run migrate` | Apply database migrations |

## Not built yet
Production auth (`Zoiko iD` OIDC), payments, renewals, transfers, DNS management, Openprovider adapter, signup/onboarding flows.
