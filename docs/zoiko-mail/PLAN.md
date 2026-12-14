# Zoiko Mail (built into ZoikoDomains, powered by Openprovider Email) — build plan

Status: draft for review, updated 2026-12-10. Work happens on the local branch `feature/zoiko-mail` in the
worktree `zoikomail-integration/` (never pushed).

Decisions taken:
- Email is **part of ZoikoDomains**: same login, account, billing, DNS, admin panel and ZoikoDomains' UI design.
- **Mail backend = Openprovider Email Solution** (white-label reseller email). We run no mail servers.
- **Nothing is taken from the previous ZoikoMail product.**
- Product model: **GoDaddy "Email & Office"** (overview with mailboxes used/purchased, users, forwards, aliases,
  set up devices, sign in to webmail, admin).
- Webmail / mail host name: **`mail.zoikodomains.com`** (white-label CNAME to Openprovider, see §4).

---

## 1. What Openprovider Email gives us (checked 2026-12-10)

Sources: [product page](https://www.openprovider.com/products/business-email-solution),
[ordering](https://openprovider.help/books/email-solution/page/how-to-order-openprovider-email-solution),
[DNS records](https://openprovider.help/books/email-solution/page/dns-records-for-openprovider-email-solution),
[white-labeling](https://openprovider.help/books/email-solution/page/how-to-set-up-white-labeling-for-the-email-solution-custom-webmail-url-and-logo),
[developer portal](https://developer.openprovider.com/).

| Item | Openprovider Email Solution |
|---|---|
| Wholesale price | from $0.70 per mailbox per month (yearly ~14% cheaper); billed per mailbox ordered |
| Storage | 15 GB per mailbox, +5 GB steps at $0.25/month |
| Included | webmail, IMAP, POP3, SMTP, unlimited aliases, unlimited forwarding, calendar & contacts, migration tool, 50 MB attachments |
| Hosting | managed by Openprovider on Google Cloud EU (servers, IP reputation, backups) |
| White label | custom webmail host + logo + colours: `mail.<our domain> CNAME mail.op-email.eu`, activate in RCP, SSL issued manually by support (12–24 h) |
| Customer DNS | `MX 10 mail.op-email.eu` · `autodiscover` and `autoconfig` CNAME `mail.op-email.eu` · SPF `v=spf1 mx a -all` · DKIM CNAME `<selector>._domainkey` (values shown in RCP) · DMARC not specified |
| Domains | Openprovider-registered or external domains; **no subdomain email yet** |
| Password policy | ≥ 8 chars, number, upper + lower case, one of `!@#$%^&` |

### ⚠ Blocker: no public mailbox API found
- The docs describe ordering and mailbox management **only in the Reseller Control Panel (RCP)**.
- Our sandbox account test (read-only GETs, 2026-12-10): `/v1/emails` and `/v1beta/emails` answer with an empty
  list (this resource is documented as *email templates*); every mailbox-style path (`/email/domains`,
  `/email/accounts`, `/mailboxes`, …) returns **501 Method is not implemented**.
- A GoDaddy-style integration (customers create mailboxes in our UI) **needs an API**. Questions for Openprovider
  are in §8. The plan below assumes an API exists; §7 gives the fallback if it does not.

---

## 2. Product scope (v1)

| Area | What the customer gets in ZoikoDomains |
|---|---|
| **Overview** | Mailboxes used vs. purchased (e.g. 12/15), per-domain mail health, "Set up devices", "Sign in to webmail" |
| **Email users** | Create mailbox, set/reset password (Openprovider policy), extra storage, delete, storage used |
| **Forwards** | Forward an address to other addresses |
| **Aliases** | Extra addresses for a mailbox |
| **Set up devices** | IMAP/SMTP settings for `mail.zoikodomains.com`, autoconfig/autodiscover (records point to Openprovider) |
| **Webmail** | `mail.zoikodomains.com` (white-labelled Openprovider webmail) — single sign-on only if the API offers it |
| **DNS** | Records added automatically for domains on our DNS (we host zones at Openprovider); copy-paste + checker for external DNS |
| **Billing** | Per-mailbox plans monthly/yearly on ZoikoDomains billing (Stripe Tax, invoices, coupons, margin guard over the $0.70 wholesale) |
| **Admin panel** | Email tab: prices, all mail domains/mailboxes, reconcile with Openprovider, suspend for abuse |

Later: My Brand per customer (only if Openprovider supports per-reseller-customer branding), extra storage
add-on UI, migration tool link, deals/bundles (domain + email).

---

## 3. Architecture

```
Customer ─► ZoikoDomains web (/email/*) ─► ZoikoDomains API
                                            ├─ mail module (new) ── MailHostAdapter
                                            │                         ├─ OpenproviderEmailAdapter (real)
                                            │                         └─ FakeMailHost (tests)
                                            ├─ DNS service (existing) ── Openprovider DNS zones
                                            ├─ billing (+ recurring)  ── Stripe (+Tax)
                                            └─ lifecycle jobs (+ mail renewals, reconcile, DNS checks)
Openprovider Email Solution ◄── mailbox calls       Webmail/IMAP/SMTP at mail.zoikodomains.com → mail.op-email.eu
```

- The same pattern as the registrar: ZoikoDomains' database is the record of what each customer bought; the
  adapter turns it into Openprovider calls; a reconcile job repairs drift.
- Openprovider bills us per mailbox; we bill the customer per mailbox (our margin). Seats in our database must
  match mailboxes at Openprovider (reconcile + admin report).
- Login, step-up, tenant scoping, audit, notifications and Terms/Privacy are the existing ZoikoDomains ones.

## 4. DNS and white label

- Platform (one time): `mail.zoikodomains.com CNAME mail.op-email.eu` in the zoikodomains.com zone, activate white
  labelling in the RCP, request SSL from Openprovider support. Then webmail, IMAP and SMTP all use
  `mail.zoikodomains.com`.
- Customer domain (automatic via our DNS service, new "Zoiko Mail" template): MX, autodiscover, autoconfig, SPF,
  DKIM CNAMEs (values from Openprovider — needs API), and a DMARC `p=none` record we add ourselves.
- Domains that are on Openprovider nameservers get records added by Openprovider automatically; our zones are hosted
  at Openprovider, so we must check whether that clashes with our full-zone replace (`syncDnsZone`).

## 5. Data model (new migrations)

| Table | Key columns |
|---|---|
| `mail_domains` | id, tenant_id, domain_id, status (PENDING_DNS / ACTIVE / SUSPENDED / REMOVING), dns_mode (MANAGED / EXTERNAL), provider_ref, created_at |
| `mailboxes` | id, tenant_id, mail_domain_id, local_part, display_name, status, extra_storage_gb, used_mb, provider_ref |
| `mail_aliases` | id, mailbox_id, address, provider_ref |
| `mail_forwards` | id, tenant_id, source_address, targets[], provider_ref |
| `mail_plans` | code, name, storage_gb, retail price per interval, wholesale cost, active |
| `mail_subscriptions` | id, tenant_id, plan_code, seats, interval, status, current_period_end, cancel_at_period_end |
| `mail_events` | audit per domain/mailbox, provider request ids |

## 6. Phases

| Phase | Delivers | Needs |
|---|---|---|
| 0. Openprovider answers | API access + docs for Email Solution (§8), wholesale price confirmed, sandbox support | Openprovider |
| 1. Foundations | migrations, `MailHostAdapter` + `FakeMailHost`, mail service (ownership, seat limits, unique addresses, step-up delete), tests | — (can start now) |
| 2. Recurring billing | mail plans, subscriptions, checkout, renewals, failed-payment flow (suspend → delete), invoices | — (can start now) |
| 3. Customer UI | Email section: overview, users, forwards, aliases, set up devices — on FakeMailHost | 1, 2 |
| 4. DNS | "Zoiko Mail" DNS template, external-DNS checker, health job | DKIM values from Openprovider |
| 5. Openprovider adapter | real calls, reconcile job, admin Email tab | 0 |
| 6. White label + launch | `mail.zoikodomains.com` CNAME + SSL, Terms/Privacy (email terms, Openprovider as sub-processor), go-live | 5 |

Phases 1–3 do not depend on Openprovider's answers.

## 7. Fallback if Openprovider has no mailbox API

1. **Order in ZoikoDomains, fulfil by staff:** customer buys seats and requests mailboxes in our UI; an admin queue
   tells staff what to create in the RCP; customer is notified when ready. Works, but slow and manual.
2. **Ask Openprovider for API access / beta** (often available to resellers on request).
3. **Different backend behind the same adapter** (e.g. another reseller email provider with an API). Our UI,
   billing and data model stay the same — only the adapter changes.

## 8. Questions for Openprovider

1. Is there an API for the Email Solution (order for a domain, create/delete mailbox, password, extra storage,
   aliases, forwards, usage, suspend)? Where are its docs? Is it in the sandbox?
2. How do we get each domain's DKIM records via API?
3. Can webmail sign a user in without a password (SSO link) from our dashboard?
4. Wholesale price for monthly vs yearly, and is billing pro-rated when mailboxes are added/removed mid-month?
5. Does auto-adding DNS records on Openprovider nameservers interact with zones we manage through the DNS API?
6. White label: one brand for our whole reseller account, or per end-customer?
7. Spam/virus filtering included? Sending limits per mailbox? Abuse handling process?
8. Data location and DPA for our Privacy Policy (sub-processor list).

## 9. Open decisions (ours)

1. Customer-facing product name ("Zoiko Mail"?).
2. Retail prices (e.g. per mailbox per month/year) over the $0.70 wholesale.
3. Own renewal loop vs Stripe Subscriptions for recurring billing.
