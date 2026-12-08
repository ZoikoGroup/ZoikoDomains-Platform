# Zoiko Domains — Openprovider White-Label Configuration Checklist

> **Goal:** Make Zoiko Domains appear 100% as a direct domain seller so customers never see Openprovider's name, emails, nameservers, or panels.

## Progress Tracker — Live Account (`RID: 331835`)

### Completed
- [x] Dedicated API access enabled on Openprovider live account
- [x] `dns-zoiko` nameserver group created in `cp.openprovider.eu`
- [x] Cloudflare `A`/`AAAA` records added for `ns1`, `ns2`, `ns3.zoikodomains.com`
- [x] **Email Verification Branding (`ive`)** saved & activated (`no-reply@zoikodomains.com`, `Zoiko Domains`)
- [x] **Whois Data Reminder (`wdrp`)** saved & activated
- [x] **FOA branding** saved & activated (`no-reply@zoikodomains.com`, `Zoiko Domains`, `TAC-URL: https://zoikodomains.com/terms`)
- [x] **TCN**, **ERRP**, and **Trade confirmation** email templates saved & activated
- [x] **WPP (WHOIS Privacy Protection)** contract signed under **Account → Contracts**

### Remaining (Pre-Launch)
- [ ] Sign registry contracts under **Account → Contracts** for priority TLDs you sell (`.com`, `.net`, `.org`, `.io`, `.co`, `.ai`, `.app`, `.dev`, `.in`, `.uk`, `.eu`)
- [ ] Request Openprovider support to switch live account currency from **GBP (£)** to **USD ($)** before funding
- [ ] Codebase: Create per-customer contact handles (`POST /customers`) and clean default DNS records on registration

### Deferred / Post-GCP Deployment (Marked Later)
- [ ] **Branded Domain Authentication (`zoikodomains.com`)** — add DNS records in Cloudflare (grey cloud) and click Verify in Openprovider *(marked Later)*
- [ ] **Enable 2FA** on Openprovider Control Panel login *(marked Later — mandatory Jan 11)*
- [ ] **GoDaddy Glue Records (Host names)** & **PowerDNS on 2 GCP `e2-micro` VMs** (`IP_1`, `IP_2`), then update `dns-zoiko` + Cloudflare IPs and set `OPENPROVIDER_NS_GROUP=dns-zoiko`
- [ ] Update Email Verification **Confirmation link** to `https://zoikodomains.com/verify-contact?email=%%email%%&authCode=%%authCode%%`
- [ ] Update FOA Transfer **Confirmation link** to `https://zoikodomains.com/transfer-confirm?domainId=%%domainId%%&authCode=%%authCode%%&domain=%%domain%%`
- [ ] Enable **API IP Allowlisting** in Openprovider for production GCP static egress IP
- [ ] Fund live Openprovider wallet & activate **Basic S Membership** when launching live

---

## 1. Default Nameservers Show `openprovider.nl / .be / .eu`

**Problem:**
When a domain is registered with the default `dns-openprovider` nameserver group, public DNS and WHOIS lookups display `ns1.openprovider.nl`, `ns2.openprovider.be`, and `ns3.openprovider.eu`.

**Solution:**
1. On `zoikodomains.com`, create `A` and `AAAA` records (plus glue records) pointing to Openprovider's DNS servers:
   - `ns1.zoikodomains.com` → `162.159.26.10` / `2400:cb00:2049:1::a29f:1a0a`
   - `ns2.zoikodomains.com` → `162.159.27.96` / `2400:cb00:2049:1::a29f:1b60`
   - `ns3.zoikodomains.com` → `162.159.48.89` / `2400:cb00:2049:1::a29f:3059`
2. In Openprovider Control Panel (**DNS management → Nameserver groups**), create a custom group (e.g., `dns-zoiko`) containing `ns1.zoikodomains.com`, `ns2.zoikodomains.com`, and `ns3.zoikodomains.com`.
3. Update `nsGroup` in `backend/src/registrar/openprovider.ts` (via `OPENPROVIDER_NS_GROUP=dns-zoiko`) so every newly registered domain uses `*.zoikodomains.com` automatically.

> **Update (Verified):** Openprovider disabled native vanity masking over `*.openprovider.nl` (`162.159.*`). Keep `dns-openprovider` until you deploy **PowerDNS on 2 GCP `e2-micro` VMs** (`IP_1`, `IP_2`), then update `dns-zoiko`, Cloudflare DNS, and GoDaddy glue records to `IP_1` / `IP_2` and set `OPENPROVIDER_NS_GROUP=dns-zoiko`.

---

## 2. DNS `SOA` Record Exposes `dns@openprovider.eu`

**Problem:**
Even with vanity nameservers, querying a domain's `SOA` record shows `ns1.openprovider.nl dns@openprovider.eu` by default.

**Solution:**
In Openprovider Control Panel (**DNS management → DNS templates**), configure a custom DNS template with your branded primary NS (`ns1.zoikodomains.com`) and hostmaster email (`hostmaster@zoikodomains.com`), and apply it to new zones.

---

## 3. ICANN Contact Verification (RAA) & WDRP Emails Show Generic/Registrar Branding

**Problem:**
ICANN requires the accredited registrar to send Contact Verification (RAA) emails and Annual WHOIS Data Reminder Policy (WDRP) emails to domain owners. By default, these come from `registrar.eu` with generic wording.

**Solution:**
In Openprovider Control Panel (**Account → Email templates / Notification center**):
1. Customize the **RAA Contact Verification** and **WDRP Annual Reminder** email templates with the **Zoiko Domains** name, logo, and support URL.
2. Set the **From Name** to `Zoiko Domains` and **From / Reply-To** address to `support@zoikodomains.com` (and verify SPF/DKIM if prompted).

---

## 4. ICANN Email Verification Landing Page Branding

**Problem:**
When a customer clicks the ICANN contact verification link inside the verification email, the hosted landing page may display generic/registrar branding.

**Solution:**
1. In Openprovider Control Panel (**Account → Settings → Email Verification Branding**), set **E-mail sender** to `no-reply@zoikodomains.com` and **Reseller name** to `Zoiko Domains`.
2. **Post-GCP Deployment:** Build a `/verify-contact` endpoint/page on `zoikodomains.com` and update the template's **Confirmation link** from `https://icann-verification.registrar.eu/?email=%%email%%&authCode=%%authCode%%` to:
   `https://zoikodomains.com/verify-contact?email=%%email%%&authCode=%%authCode%%`

---

## 5. Outbound Transfer (FOA) & Domain Trade Emails

**Problem:**
During an outbound transfer or ccTLD ownership trade, ICANN/registry rules trigger confirmation emails (Form of Authorization) to the registrant.

**Solution:**
In Openprovider Control Panel (**Account → Email templates**), customize all **Transfer** and **Trade** notification templates with **Zoiko Domains** branding and support contact details.

---

## 6. WHOIS Privacy Protection Blocked (`Wpp contract is not signed`)

**Problem:**
Toggling WHOIS Privacy ON fails with `400: Wpp contract is not signed (code 19010)`, leaving customer contact details unmasked in WHOIS.

**Solution:**
In Openprovider Control Panel, accept/sign the **WPP (WHOIS Privacy Protection)** addendum once for your reseller account. Zoiko Domains' **Privacy protection** toggle will immediately start masking registrant details upstream.

---

## 7. Shared Reseller Contact Handle Used on Customer Domains

**Problem:**
If every domain is registered under the reseller's own handle (`VZ000002-IN`), reseller emails and reseller company details appear on domain records, and reseller notification emails go to your inbox instead of tracking individual customer contacts.

**Solution:**
1. Create a per-customer contact handle via `POST /customers` using the customer's verified profile during onboarding/checkout and pass that handle as `owner_handle` / `admin_handle` / `tech_handle` / `billing_handle` when registering.
2. Set **Account → Company details** in Openprovider to **Zoiko Domains** as a fallback.

---

## 8. Customer Facing External Openprovider Panels (`RCP` / `Single Domain DNS Panel`)

**Problem:**
Sharing external Openprovider DNS panel or control panel URLs directly exposes `openprovider.nl` in the browser URL bar.

**Solution:**
Never share external Openprovider URLs. All DNS records, subdomains, child nameservers, redirects, DNSSEC, SSL, auth codes, transfers, and activity logs are already hosted inside Zoiko Domains (`/domains/[domainId]`, `/dns-security`, `/transfers`).

---

## 9. Reseller Notification & Promo Emails

**Problem:**
Openprovider sends transactional emails containing wholesale pricing (`$11.86 USD`) and promo links (`openprovider.promo`) to the reseller account email.

**Solution:**
1. Keep those notifications strictly on your internal operations email (customers never receive them).
2. Send all customer-facing receipts, OTPs, expiry reminders, and security alerts from **Zoiko Domains** via **Resend** (`no-reply@zoikodomains.com`).

---

## 10. Newly Registered Domains Showing Openprovider Parking Page

**Problem:**
If a domain is registered with an empty DNS zone or Openprovider's default parking template, visiting the domain before the customer adds records may show an Openprovider parking/default page.

**Solution:**
Automatically apply Zoiko's clean default DNS records (`A @`, `CNAME www`, `TXT @` or a branded Zoiko "Domain Registered" landing IP) on registration, or configure a custom default DNS template in Openprovider.

---

## 11. SSL Validation & Certificate Branding

**Problem:**
Raw Openprovider SSL product names (`Comodo` / `Sectigo`) or reseller order IDs could leak upstream vendor details if shown raw.

**Solution:**
Map all SSL products to **Zoiko Essential DV SSL** and **Zoiko Wildcard DV SSL** in Zoiko's backend/UI (already implemented in `DomainDnsService.orderSsl`), and use **Automatic DNS Validation** inside Zoiko's DNS zone so customers don't interact with external validation portals.

---

## 12. Production API Security & Reseller Balance Continuity

**Problem:**
Insufficient reseller balance or leaked credentials causes mid-checkout failures where Stripe succeeds/authorizes but registration fails, creating customer-visible errors.

**Solution:**
1. In Openprovider (**Account → API access**), enable **IP Allowlisting** restricted to your production server's static IP(s) and use separate production credentials from sandbox.
2. Maintain a pre-funded reseller wallet balance (plus auto-top-up / low-balance alerts) so live registrations, renewals, and SSL orders never fail.

---

## 13. ICANN Public WHOIS / RDAP Legal Requirement (Important Limitation)

**Problem:**
Even when everything above is configured, running a public `whois` or RDAP lookup on a gTLD (`.com`, `.net`, etc.) still displays `Registrar: Hosting Concepts B.V. d/b/a Openprovider` and `IANA ID: 1647`.

**Solution:**
1. **Why this happens:** ICANN legally requires every gTLD WHOIS/RDAP record to identify the **IANA-accredited registrar of record**; no reseller can hide that field via Openprovider settings.
2. **How to eliminate even that (long-term):** Only becoming your own **ICANN-accredited registrar** removes Openprovider from public WHOIS. Until then, all customer touchpoints (website, checkout, billing, emails, nameservers, DNS, SSL, and support) remain 100% **Zoiko Domains**.
