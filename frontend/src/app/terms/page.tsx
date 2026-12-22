import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { BrandMark } from '@/components/ui/BrandMark';

export const metadata: Metadata = {
  title: 'Terms of Service — Zoiko Domains',
  description: 'Terms of Service and Domain Registration Agreement for Zoiko Domains (Zoiko Tech Inc.).',
};

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-[#f4f5f4] text-[#171717]">
      <header className="border-b border-[#e5e5e5] bg-white">
        <div className="mx-auto flex max-w-[920px] items-center justify-between px-6 py-4">
          <Link href="/" className="inline-flex items-center gap-2">
            <BrandMark size="sm" />
          </Link>
          <nav className="flex items-center gap-5 text-[13px] font-medium text-[#525252]">
            <Link href="/terms" className="text-[#171717] font-semibold">
              Terms
            </Link>
            <Link href="/privacy" className="hover:text-[#171717]">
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
              Legal &amp; Registration Agreement
            </p>
            <h1 className="mt-1.5 text-[28px] font-semibold tracking-[-0.02em] text-[#171717]">
              Terms of Service
            </h1>
            <p className="mt-1 text-[13px] text-[#737373]">
              Effective Date: December 1, 2026 · Last updated: December 22, 2026 · Operated by Zoiko Tech Inc. (d/b/a Zoiko Domains)
            </p>
          </div>

          <div className="mt-7 space-y-7 text-[14px] leading-[22px] text-[#404040]">
            <section>
              <h2 className="text-[16px] font-semibold text-[#171717]">1. Acceptance of Terms</h2>
              <p className="mt-2">
                By creating an account, searching, registering, renewing, transferring, or managing any domain name,
                DNS zone, or SSL certificate through <strong>Zoiko Domains</strong> (operated by{' '}
                <strong>Zoiko Tech Inc.</strong>), you agree to be bound by these Terms of Service and all applicable
                ICANN and registry policies.
              </p>
            </section>

            <section>
              <h2 className="text-[16px] font-semibold text-[#171717]">
                2. Domain Registrations &amp; Final Sale (No-Refund Policy)
              </h2>
              <p className="mt-2">
                Domain registrations and renewals are submitted to global registries in real time and cannot be reversed
                once completed.{' '}
                <strong>
                  All domain purchases and renewals are final with no cancellations or refunds once completed,
                  including for spelling or typing mistakes.
                </strong>{' '}
                Please verify exact domain spelling, extension, and registration term before confirming payment.
              </p>
            </section>

            <section>
              <h2 className="text-[16px] font-semibold text-[#171717]">
                3. Billing, Currency &amp; Payment Authorization
              </h2>
              <p className="mt-2">
                Prices may be displayed in your preferred display currency (such as USD, INR, EUR, GBP, CAD, or AUD)
                for convenience, but{' '}
                <strong>all final charges and official receipts are processed and debited in USD ($)</strong> via
                Stripe. Payments are authorized at checkout and captured only when domain registration or renewal
                succeeds; if upstream provisioning fails, the authorization hold is voided automatically.
              </p>
              <p className="mt-2">
                <strong>Taxes.</strong> Sales tax, VAT or GST is added at checkout where it applies, based on your
                billing address. If you are a business and give a valid tax ID, the reverse charge may apply and you
                are responsible for accounting for the tax. You must keep your billing address and tax ID accurate.
              </p>
              <p className="mt-2">
                <strong>Invoices.</strong> A numbered invoice is issued for each paid order and a credit note for each
                refund. Both can be downloaded as PDFs from your order history.
              </p>
              <p className="mt-2">
                <strong>Saved cards &amp; automatic renewal.</strong> You may save cards with Stripe. If you turn on
                automatic renewal, you authorize us to charge your default saved card (or the card used for the
                original purchase) for each renewal at the renewal price shown before it is due. You can turn off
                automatic renewal or remove a card at any time in your billing settings.
              </p>
              <p className="mt-2">
                <strong>Introductory prices.</strong> Introductory first-year prices apply once per account per domain
                extension and may require a minimum multi-year term. Renewals are charged at the standard renewal
                price.
              </p>
            </section>

            <section>
              <h2 className="text-[16px] font-semibold text-[#171717]">
                4. Accurate Registrant Data &amp; ICANN Verification
              </h2>
              <p className="mt-2">
                You must provide accurate, up-to-date contact information (name, email, phone, and postal address).
                Under ICANN Registrar Accreditation Agreement (RAA) rules, you must complete email verification
                within the required window. Failure to verify your registrant email or maintain accurate WHOIS data may
                result in domain suspension until verified.
              </p>
              <p className="mt-2">
                <strong>Registry eligibility.</strong> Some extensions have their own rules, which you must meet for as
                long as you hold the domain: <strong>.us</strong> requires a genuine connection to the United States,
                <strong> .ca</strong> requires Canadian presence (or a qualifying legal type), and <strong>.eu</strong>{' '}
                is limited to residents of the EU/EEA and EU citizens. <strong>.de</strong> domains are registered with
                working nameservers. The answers you give at checkout are sent to the registry, which may verify them
                and may suspend or delete a domain if they are false.
              </p>
            </section>

            <section>
              <h2 className="text-[16px] font-semibold text-[#171717]">
                5. Transfers, Locks &amp; Auth Codes
              </h2>
              <p className="mt-2">
                Eligible domains may be transferred in or out in accordance with ICANN&apos;s Transfer Policy (including
                standard 60-day post-registration or post-contact-change locks where required by the registry). EPP
                authorization codes and registrar transfer lock controls are available directly in your Zoiko Domains
                control panel at no additional fee.
              </p>
            </section>

            <section>
              <h2 className="text-[16px] font-semibold text-[#171717]">
                6. Acceptable Use &amp; Security
              </h2>
              <p className="mt-2">
                You may not use Zoiko Domains services, DNS zones, or URL forwarding for phishing, malware
                distribution, spam, intellectual property infringement, or unlawful activity. We reserve the right to
                suspend or lock domains subject to verified abuse reports, court orders, or registry directives.
              </p>
              <p className="mt-2">
                Anyone can report abuse, without an account, using our{' '}
                <Link href="/abuse" className="font-medium text-[#4d7c0f] hover:underline">
                  abuse report form
                </Link>{' '}
                or by emailing{' '}
                <a href="mailto:abuse@zoikodomains.com" className="font-medium text-[#4d7c0f] hover:underline">
                  abuse@zoikodomains.com
                </a>
                . We acknowledge every report, investigate it, and review reports from law enforcement and consumer
                protection agencies within 24 hours. Where abuse is confirmed we may contact you and suspend, lock,
                redirect or delete the domain, without refund.
              </p>
              <p className="mt-2">
                <strong>Websites built with Zoiko.</strong> If you create and publish a website on your domain using the
                Zoiko website builder, you are responsible for everything it says and shows. You must not use it to
                impersonate a person or company, to offer another company&apos;s login, account, refund or support
                services, to ask visitors for passwords, card numbers or security codes, to spread malware, to sell or
                promote illegal goods or services, or to infringe anyone&apos;s rights. We check the content you enter
                before it is saved and again before it is published, and we may refuse content that breaks these rules.
                Where we receive a credible report, or believe these rules have been broken, we may take a website
                offline at once and without notice, stop it being published again until we have reviewed it, and keep a
                record of it. This does not entitle you to a refund. If your domain expires, your website goes offline
                straight away; if you renew the domain, the website comes back on its own. We keep the website of an
                expired domain for 90 days and then delete it, and we delete it at once if the domain is transferred
                away or released. To report a website, use our{' '}
                <Link href="/abuse" className="font-medium text-[#4d7c0f] hover:underline">
                  abuse report form
                </Link>{' '}
                or email{' '}
                <a href="mailto:abuse@zoikodomains.com" className="font-medium text-[#4d7c0f] hover:underline">
                  abuse@zoikodomains.com
                </a>{' '}
                with the web address of the page.
              </p>
              <p className="mt-2">
                If you switch on the contact form for your website, messages from visitors are sent to the email address
                of your Zoiko account. You are responsible for how you use them and for answering visitors lawfully, and
                you must not use the form to send visitors unwanted marketing.
              </p>
            </section>

            <section>
              <h2 className="text-[16px] font-semibold text-[#171717]">
                7. Limitation of Liability
              </h2>
              <p className="mt-2">
                To the maximum extent permitted by law, Zoiko Tech Inc. is not liable for indirect, incidental, or
                consequential damages, lost profits, or domain expiration resulting from missed renewal notices,
                unverified contact emails, or third-party registry outages.
              </p>
            </section>

            <section className="rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-5">
              <h2 className="text-[15px] font-semibold text-[#171717]">8. Contact &amp; Legal Notices</h2>
              <p className="mt-1.5 text-[13.5px] text-[#525252]">
                <strong>Zoiko Tech Inc.</strong> (Zoiko Domains)
                <br />
                US Headquarters: 1401 21st Street, Suite R, Sacramento, CA 95811, United States
                <br />
                UK Office: 167–169 Great Portland Street, 5th Floor, London W1W 5PF, United Kingdom
                <br />
                Support &amp; Legal:{' '}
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
                </a>
              </p>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
