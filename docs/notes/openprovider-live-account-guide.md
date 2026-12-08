# Openprovider Live Account — Requirements, Deposit Limits & Disadvantages

A concise reference for opening and operating a live Openprovider reseller account (`cp.openprovider.eu`) for **Zoiko Domains**.

---

## 1. Signup Fee & Minimum Deposit
- **Account Signup Fee:** **$0** (free to open a standard reseller account).
- **Mandatory Minimum Deposit to Open:** **$0** — no upfront deposit is required just to create or hold a basic reseller account.
- **Prepaid Top-Up Limits (when adding funds to purchase domains/SSL):**
  - **Minimum top-up:** **$2** (some payment channels/legacy flows start at $20).
  - **Maximum single top-up:** **$15,000**.
- **Top-Up Processing Fees:**
  - **Credit/Debit Cards (Visa, Mastercard, Amex), Apple Pay, Google Pay:** **3%**
  - **PayPal:** **5%**
  - **Bank Transfer (SEPA EUR / iDEAL):** **0%** (primarily for EU/EUR accounts)

---

## 2. Documents & KYC Verification
- **Opening a standard reseller account:** Requires standard business/contact profile details and email/phone verification (no heavy upfront documents required just to register).
- **When KYC / documents are required:**
  - **Compliance / high-volume reviews** or specific payment methods.
  - **Registry-specific domain rules** (e.g. `.in` e-KYC via DigiLocker/EntityLocker/APISetu, or `.eu`/`.nl`/`.de`/`.fr` NIS2 identity checks). Openprovider provides automated end-customer Identity Verification (approx. €0.30 essential document check / €0.50 document + selfie check deducted from your wallet).
  - **WPP (WHOIS Privacy Protection):** Requires accepting/signing the WPP addendum once in the Openprovider control panel.

---

## 3. Membership vs. Pay-As-You-Go Pricing
- **Pay-As-You-Go (Free account):** Pay slightly higher non-member wholesale rates per domain and extra for WPP. Best for initial live testing and low early volume.
- **Openprovider Membership (Paid plan):** Unlocks registry cost-price domains + included WPP and product discounts for a recurring membership fee. Best once domain volume justifies the subscription cost.

---

## 4. Disadvantages & Operational Gotchas
1. **3%–5% Wallet Top-Up Fee:** Card and PayPal wallet top-ups add 3%–5% on top of wholesale prices (in addition to Stripe processing fees charged on customer checkouts), reducing margin unless factored into TLD commission rules or paid via fee-free bank transfer.
2. **Prepaid Wallet Failure Risk:** Domains are paid in real time from your prepaid wallet. If the balance drops below the registration cost, checkout fails mid-order even after the customer's card is authorized (Zoiko's Stripe authorize → register → capture/void flow prevents charging the customer on failure, but the order still fails).
3. **No Sandbox → Live Auto-Sync:** Nameserver groups (`dns-zoiko`), custom `SOA` DNS templates, RAA/WDRP email templates, WPP contract acceptance, and API IP allowlists configured in `cp.sandbox.openprovider.nl` must be configured separately in `cp.openprovider.eu`.
4. **Public WHOIS / RDAP Still Shows Openprovider:** Even with full white-labeling, ICANN legally requires public gTLD WHOIS/RDAP records to identify the accredited registrar of record (`Registrar: Hosting Concepts B.V. d/b/a Openprovider`, `IANA ID: 1647`) until Zoiko obtains its own ICANN accreditation.
5. **Non-Refundable Registrations:** Once Openprovider submits a domain registration to the registry, the wallet deduction is immediate and generally non-refundable (matching Zoiko Domains' final-sale / no-cancellation policy).
6. **Reseller-Oriented Panel & Support:** The control panel is designed for technical resellers rather than beginners, and support response times depend on membership/volume tier.

---

## 5. Practical Launch Path
1. Open the live Openprovider account for **$0** (`cp.openprovider.eu`).
2. Fund **$20–$50** initially for live smoke testing (domain registration, DNS, WPP, SSL).
3. Complete the live control panel items in [openprovider-whitelabel-checklist.md](openprovider-whitelabel-checklist.md) (`dns-zoiko`, `SOA` template, RAA/WDRP branding, WPP contract, API IP allowlist).
4. Upgrade to a paid Membership plan once sales volume justifies the subscription fee.
