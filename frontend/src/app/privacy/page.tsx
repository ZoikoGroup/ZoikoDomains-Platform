import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { BrandMark } from '@/components/ui/BrandMark';

export const metadata: Metadata = {
  title: 'Privacy Policy — Zoiko Domains',
  description: 'Privacy Policy and Data Protection Notice for Zoiko Domains (Zoiko Tech Inc.).',
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[#f4f5f4] text-[#171717]">
      <header className="border-b border-[#e5e5e5] bg-white">
        <div className="mx-auto flex max-w-[920px] items-center justify-between px-6 py-4">
          <Link href="/" className="inline-flex items-center gap-2">
            <BrandMark size="sm" />
          </Link>
          <nav className="flex items-center gap-5 text-[13px] font-medium text-[#525252]">
            <Link href="/terms" className="hover:text-[#171717]">
              Terms
            </Link>
            <Link href="/privacy" className="text-[#171717] font-semibold">
              Privacy Policy
            </Link>
            <Link href="/contact" className="hover:text-[#171717]">
              Contact
            </Link>
            <Link href="/abuse" className="hover:text-[#171717]">
              Report Abuse
            </Link>
            <Link
              href="/login"
              className="rounded-[8px] bg-[#181a15] px-3.5 py-1.5 text-[12.5px] font-semibold text-[#D8EC36] hover:bg-[#2a2d24]"
            >
              Sign in
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[920px] px-6 py-10">
        <div className="rounded-[14px] border border-[#e5e5e5] bg-white p-8 shadow-[0_1px_3px_rgba(0,0,0,0.04)] sm:p-10">
          <div className="border-b border-[#eeeeee] pb-6">
            <p className="font-[family-name:var(--font-mono)] text-[11.5px] font-medium uppercase tracking-[0.06em] text-[#4d7c0f]">
              Data Protection &amp; Privacy
            </p>
            <h1 className="mt-1.5 text-[28px] font-semibold tracking-[-0.02em] text-[#171717]">
              Privacy Policy
            </h1>
            <p className="mt-1 text-[13px] text-[#737373]">
              Effective Date: December 1, 2026 · Last updated: December 22, 2026 · Zoiko Tech Inc. (d/b/a Zoiko Domains)
            </p>
          </div>

          <div className="mt-7 space-y-7 text-[14px] leading-[22px] text-[#404040]">
            <section>
              <h2 className="text-[16px] font-semibold text-[#171717]">1. Information We Collect</h2>
              <p className="mt-2">
                When you register an account or purchase domains through <strong>Zoiko Domains</strong>, we collect
                your name, email address, phone numbers, postal address, organization name (for business accounts),
                domain configuration records, and security metadata (such as active device sessions and two-factor
                authentication settings).
              </p>
              <p className="mt-2">
                <strong>Website builder.</strong> If you use the website builder, the category, site name, description
                and any change requests you type are sent to an AI text service (currently Groq and Google Gemini) so it
                can draft the wording of your page, and are saved with your website. We do not send your name, email
                address, payment details or account information with them, so please do not type passwords, card
                numbers or other personal or confidential information into these fields. The services handle the text
                under their own terms. The number of drafts you can request each day is limited.
              </p>
              <p className="mt-2">
                <strong>Contact forms on websites.</strong> If the owner of a website built with Zoiko switches on its
                contact form, the name, email address and message a visitor types are sent by email to the email address
                of the website owner's Zoiko account. We do not keep a copy, except briefly if sending has to be
                retried. We also use the visitor's network address for a short time to limit how many messages one
                person can send. The website owner decides how the message is used.
              </p>
            </section>

            <section>
              <h2 className="text-[16px] font-semibold text-[#171717]">2. Payment Information</h2>
              <p className="mt-2">
                All card payments are processed securely through <strong>Stripe</strong>. Zoiko Domains does not store
                raw credit or debit card numbers on our servers — we retain only tokenized Stripe references, card
                brand/last-4 digits, and receipt numbers for billing history and PDF invoices.
              </p>
              <p className="mt-2">
                <strong>Saved cards.</strong> If you save a card, it is stored by Stripe on your Stripe customer
                record, not by us. We keep only which card you chose for automatic renewals. You can remove a saved
                card at any time in{' '}
                <Link href="/billing/orders?tab=payment-methods" className="font-medium text-[#4d7c0f] hover:underline">
                  Billing → Payment methods
                </Link>
                .
              </p>
              <p className="mt-2">
                <strong>Tax.</strong> To charge the correct sales tax, VAT or GST we send your billing country and
                address, and any business tax ID (VAT/GST number) you enter, to Stripe Tax for calculation. A valid
                business tax ID may let us apply the reverse charge.
              </p>
              <p className="mt-2">
                <strong>Invoices.</strong> We issue a numbered invoice for every paid order and a credit note for every
                refund. Invoices record your name, billing address, tax ID and what you bought, and we keep them for as
                long as tax and accounting law requires (generally up to 10 years), even after you close your account.
              </p>
            </section>

            <section>
              <h2 className="text-[16px] font-semibold text-[#171717]">
                3. Domain WHOIS &amp; ICANN Compliance
              </h2>
              <p className="mt-2">
                ICANN and domain registries require accurate registrant contact details for domain ownership and RAA
                email verification. Where supported by the registry, you may enable{' '}
                <strong>WHOIS Privacy Protection (WPP)</strong> in your domain settings to mask personal contact
                details from public WHOIS/RDAP lookups.
              </p>
              <p className="mt-2">
                Some registries have their own eligibility rules. For <strong>.us</strong> we collect your connection
                to the United States (nexus) and intended use; for <strong>.ca</strong> your Canadian legal type; and
                for <strong>.eu</strong> your EU/EEA residence or EU citizenship. These answers, with your registrant
                contact details, are passed through our registrar partner (Openprovider) to the registry concerned,
                which may check them.
              </p>
            </section>

            <section>
              <h2 className="text-[16px] font-semibold text-[#171717]">4. Security &amp; Retention</h2>
              <p className="mt-2">
                We protect your account with scrypt password hashing, optional RFC 6238 TOTP two-factor authentication,
                HTTP-only session cookies, step-up identity verification (&ldquo;Verify it&apos;s you&rdquo;) for
                sensitive changes, and immutable domain activity logs.
              </p>
            </section>

            <section>
              <h2 className="text-[16px] font-semibold text-[#171717]">
                5. Your Privacy Rights (GDPR &amp; CCPA/CPRA)
              </h2>
              <p className="mt-2">
                Depending on your jurisdiction, you have the right to access, correct, export, or request deletion of
                your personal data, and to manage optional email notification preferences directly from{' '}
                <Link href="/account?tab=notifications" className="font-medium text-[#4d7c0f] hover:underline">
                  Account → Notification Preferences
                </Link>
                .
              </p>
              <p className="mt-2">
                Every optional email (such as product updates, registration and DNS change notices) has an
                unsubscribe link, and supporting mail apps show a one-click unsubscribe button. Security, billing and
                legally required notices (such as ICANN renewal reminders and receipts) cannot be turned off while you
                have an account.
              </p>
            </section>

            <section id="abuse-reports">
              <h2 className="text-[16px] font-semibold text-[#171717]">6. Abuse Reports</h2>
              <p className="mt-2">
                Anyone can report abuse using our{' '}
                <Link href="/abuse" className="font-medium text-[#4d7c0f] hover:underline">
                  abuse report form
                </Link>
                . We use the reporter&apos;s name, email address, the report and its evidence links, and the IP address
                it was sent from only to investigate the report, prevent misuse of the form, and meet our ICANN
                obligations. We may share the report with the domain&apos;s registrant, registry, hosting provider or law
                enforcement where needed to deal with the abuse, but we do not reveal the reporter&apos;s identity to the
                registrant without consent unless the law requires it.
              </p>
            </section>

            <section className="rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-5">
              <h2 className="text-[15px] font-semibold text-[#171717]">7. Privacy Contact</h2>
              <p className="mt-1.5 text-[13.5px] text-[#525252]">
                <strong>Zoiko Tech Inc.</strong> — Privacy &amp; Compliance
                <br />
                1401 21st Street, Suite R, Sacramento, CA 95811, United States
                <br />
                167–169 Great Portland Street, 5th Floor, London W1W 5PF, United Kingdom
                <br />
                Email:{' '}
                <a
                  href="mailto:support@zoikodomains.com"
                  className="font-medium text-[#4d7c0f] hover:underline"
                >
                  support@zoikodomains.com
                </a>
                <br />
                Abuse:{' '}
                <a href="mailto:abuse@zoikodomains.com" className="font-medium text-[#4d7c0f] hover:underline">
                  abuse@zoikodomains.com
                </a>{' '}
                or the{' '}
                <Link href="/abuse" className="font-medium text-[#4d7c0f] hover:underline">
                  report form
                </Link>
              </p>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
