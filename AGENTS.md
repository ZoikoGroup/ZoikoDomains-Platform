# AGENTS.md — rules for any AI agent (Antigravity / Gemini, Claude, Copilot, …)

Read this whole file before doing anything.

## 1. What this folder is

`zoikomail-integration/` is a **git worktree** of the ZoikoDomains repository on the local branch
**`feature/zoiko-mail`**. It is where we build **our own email service as part of ZoikoDomains**.

- The main project folder `f:\CodeSpace\zoikodomains\` (branch `vigneshzoiko`) is the same repository checked out
  elsewhere. **Do not touch it.** This worktree is your whole workspace.
- When the email work is ready, the user merges `feature/zoiko-mail` into the main branch. That is the user's call.

## 2. What we are building

Our own email service, **fully part of ZoikoDomains**: same account, login, billing (tax, invoices, coupons), DNS
and admin panel, in **ZoikoDomains' own UI design**. Product model: **GoDaddy "Email & Office"**: overview with
mailboxes used vs. purchased, email users, forwards, aliases, set up devices, webmail with single sign-on, admin
settings, per-mailbox plans with recurring billing. Mail host: **`mail.zoikodomains.com`**.

- Backend: a new `mail` module in `backend/src` (services, store methods, routes in `app.ts`), mailbox backend
  is **Openprovider Email Solution** behind a `MailHostAdapter` with a fake adapter for tests (same pattern as
  `backend/src/registrar/`). We run no mail servers.
- Frontend: an "Email" section in `frontend/src/app` and `frontend/src/features`, reusing ZoikoDomains components.
- Shared: DTOs and zod schemas in `shared/src/index.ts`. Database: new SQL files in `database/migrations/`.
- **Do not use anything from the previous ZoikoMail product** (`f:\CodeSpace\zoikomail\`): no code, UI or design.
- Full plan and phases: `docs/zoiko-mail/PLAN.md`. Start a phase only when the user says so.

## 3. Hard rules

1. **Stay inside `zoikomail-integration/`.** Do not read, edit, build, test or run git commands in
   `f:\CodeSpace\zoikodomains\` outside this folder, in `f:\CodeSpace\zoikomail\`, or anywhere else in `f:\CodeSpace\`.
   Never `cd ..` out of this folder. Scope every search to this folder (a search from the parent finds every file twice).
2. **Never push.** `feature/zoiko-mail` is local only; pushing it is blocked by a `pre-push` hook and a git setting.
   Do not change, remove or bypass them (no `--no-verify`, no remote or config changes, no PRs).
   Commit locally only when the user asks.
3. **Do not switch branches** in this worktree and do not check out `vigneshzoiko` here.
4. **Only the sandbox database and ports:** Postgres container `zoiko-int-domains-db` on **5443**, API **4300**,
   web **3301**. Never start, stop or change `zoiko-domains-db` (5433) or anything not named `zoiko-int-*`.
5. **Secrets:** `.env` and `frontend/.env.local` hold real keys (Stripe test, Openprovider sandbox, etc.).
   Never print, log, commit or share their values; refer to variable names only. Never commit `.env*` files.
6. Openprovider stays in **sandbox mode** (keep the sandbox-only guard). Openprovider is the only registrar.
7. Keep changes focused: no major dependency upgrades, no reformatting whole files, no unrelated rewrites.
8. When unsure, stop and ask the user.

## 4. How to run (sandbox)

```
docker compose -f database/docker-compose.mail-sandbox.yml up -d          # Postgres on 5443
# apply migrations in order:
for f in database/migrations/*.sql; do docker exec -i zoiko-int-domains-db sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$f"; done
npm run dev:backend                                                         # API on 4300 (PORT in .env)
cd frontend && npx next dev --port 3301                                     # web on 3301
cd backend && npx vitest run                                                # tests
npx tsc --noEmit -p backend   (and -p shared, -p frontend)                   # typecheck
```
Do not change the port in `frontend/package.json` or `database/docker-compose.yml`: those files are shared with
the main branch. The sandbox uses `docker-compose.mail-sandbox.yml` and the `--port 3301` flag instead.

## 5. Project facts

- Stack: npm workspaces `frontend` (Next.js 15; browser calls `/api/v1/*`, proxied by
  `frontend/src/app/api/v1/[...path]/route.ts`), `backend` (Fastify, zod v4, pg, Vitest), `shared`
  (`@zoiko/shared`), `database` (SQL migrations).
- Storage behind a `Store` interface (`backend/src/store/types.ts`) with `memory.ts` (tests) and `postgres.ts`.
- Tenant IDs are TEXT (e.g. `zoiko-admin`), not UUID. Errors are RFC 9457 problem+json (`ProblemError`).
- Existing pieces to reuse: auth + step-up, DNS service + templates (`backend/src/domain/dns-templates.ts`),
  payments + Stripe Tax + invoices + coupons + margin guard, email service (transactional), lifecycle jobs,
  admin panel tabs, notifications, abuse reports.

## 6. How to work

Plan briefly, tell the user, change code in small steps. After changes: typecheck and run the tests of the
package you changed. Report honestly what changed, what was tested and what failed.
