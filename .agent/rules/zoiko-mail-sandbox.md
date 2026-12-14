# GEMINI.md

## What we are building

We are creating **our own email service, built into ZoikoDomains and fully compatible with it**. It is not a
separate app: customers use the same ZoikoDomains account, login, billing (with tax and invoices), DNS, admin
panel and UI design. When a customer adds email to a domain, its mail DNS records (MX, SPF, DKIM, DMARC,
autoconfig) are set up automatically because ZoikoDomains already hosts the domain's DNS.

- Model: GoDaddy "Email & Office" (overview with mailboxes used vs. purchased, email users, forwards, aliases,
  set up devices, webmail with single sign-on, admin settings, per-mailbox plans with recurring billing).
- Mail host: `mail.zoikodomains.com`.
- Technical shape: a new `mail` module in the ZoikoDomains backend and an "Email" section in its frontend; mailboxes
  are provided by **Openprovider Email Solution** behind a `MailHostAdapter`, with a fake adapter for tests.
  We run no mail servers. Webmail is white-labelled at `mail.zoikodomains.com`.
- **Nothing is used from the previous ZoikoMail product.**
- Full plan and phases: `docs/zoiko-mail/PLAN.md`. Start a phase only when the user says so.

## Rules

Read **AGENTS.md** in this folder first; it is the full rulebook. The essentials:

1. Your workspace is this folder (`zoikomail-integration/`, git worktree, branch `feature/zoiko-mail`) only.
   `f:\CodeSpace\zoikodomains\` outside this folder, `f:\CodeSpace\zoikomail\` and all other folders are off limits.
2. Never push, never switch branches here, never touch remotes, git config or the `pre-push` hook.
3. Never print or share secrets from `.env` or `frontend/.env.local`; never commit `.env*`.
4. Only the sandbox database and ports: container `zoiko-int-domains-db` (5443), API 4300, web 3301.
5. Do not edit `frontend/package.json` ports or `database/docker-compose.yml`; use `docker-compose.mail-sandbox.yml`
   and `npx next dev --port 3301`.
