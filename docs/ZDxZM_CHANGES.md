# ZDxZM Integration — ZoikoDomains side (change & rollback record)

**Branch:** `ZDxZM` (created from `vigneshzoiko` @ `2aeb9a6d014fd206669a9917f61b8a4a26b9e8de`)
**Date:** 2026-12-31
**Paired repo:** Zoiko Mail, branch `ZDxZM` (see its own `ZDxZM_CHANGES.md`)

Full backups of BOTH repos (all refs) taken before this branch:
`F:/CodeSpace/ZDxZM-backups/2026-12-31/zoikodomains-FULL.bundle` (+ `RESTORE_FROM_BACKUP.txt`).

---

## What this branch does
Switches ZoikoDomains email from the old in-app/OpenProvider/OpenSRS mail model to the
standalone **Zoiko Mail** product (Titan-style), provisioned via Zoiko Mail's service API.
ZoikoDomains stays the record of ownership, seats and billing; mailboxes live in Zoiko Mail.

## What CHANGED (by area)
- **Legacy mail backends removed (deleted files):** `backend/src/mail/openprovider-mail-host.ts`,
  `opensrs-host.ts`, `vault.ts`, and the entire in-app webmail (`backend/src/webmail/*`,
  `frontend/src/app/webmail/*`, `frontend/src/features/webmail/*`, `frontend/src/lib/webmail-api.ts`)
  and their tests.
- **Zoiko Mail adapter added:** `backend/src/mail/zoikomail-host.ts` (MAIL_PROVIDER=zoikomail) and
  `zoikomail-sso.ts` (Open-webmail SSO).
- **External-domain ("Own domains") feature removed** end-to-end (code + UI + admin), because
  ZoikoDomains now sells email ONLY for ZD-registered domains.
- **mail-dns:** ZM owns all records (no autoconfig generation by ZD); added `OWNERSHIP` purpose.
- **Plans:** added `monthlyCredits` field; seeded 4 tiers (10/20/30/50 GB) mirroring ZM prices;
  all editable in admin (`MailPlansPanel`).
- **DNS records VALUE cell** display fix (fixed-size, scrollable, no scrollbars).

## What was DESTROYED / is destructive
1. **Deleted source files** — recoverable from git history or the backup bundle.
2. **DB migration `090_drop_external_mail_domains.sql` is DESTRUCTIVE** — it
   `DROP TABLE mail_domain_claims` and drops `mail_domains.verification_code`.
   Running it on a database permanently deletes that data (only external-domain claims;
   confirmed the sole user was zoikoairways and OK to drop).

## Migrations added (run order; apply only at deploy)
| File | Type | Safe to re-run | Reversible |
|---|---|---|---|
| `089_mailbox_zoikomail_id.sql` | additive (column) | yes | yes |
| `090_drop_external_mail_domains.sql` | **DESTRUCTIVE** (drop table + column) | yes | **NO — back up first** |
| `091_mail_plan_credits.sql` | additive (column + seed rows) | yes | yes |

## Production env required (set in GCP secrets, never commit)
```
MAIL_PROVIDER=zoikomail
ZOIKOMAIL_API_URL=<ZM API base>
ZOIKOMAIL_CLIENT_ID=<service client id>
ZOIKOMAIL_CLIENT_SECRET=<service client secret>
ZOIKOMAIL_SSO_ENABLED=true
MAIL_PUBLIC_HOST=mail.zoikomail.com
```
If `MAIL_PROVIDER` is not `zoikomail`, ZD silently falls back to the fake host.

---

## How to ROLL BACK safely

### Code (non-destructive, git-reversible)
- Not merged yet: just **don't merge `ZDxZM` to `main`**. Production is unaffected.
- To discard the branch entirely: `git checkout vigneshzoiko && git branch -D ZDxZM`.
- To undo after merge: `git revert <merge commit>` (or reset to `2aeb9a6`).
- Full restore from backup: `git clone zoikodomains-FULL.bundle zoikodomains-restored`.

### Database (code revert does NOT undo migrations)
- **Before applying 090 in prod, snapshot the DB.**
- 089 / 091 are additive — leaving the columns in place is harmless after a code rollback.
- 090 is destructive — to recover dropped data you must **restore the pre-migration DB backup**.

### Env
- Unset / revert `MAIL_PROVIDER` (and the ZOIKOMAIL_* vars) to detach ZD from Zoiko Mail.
