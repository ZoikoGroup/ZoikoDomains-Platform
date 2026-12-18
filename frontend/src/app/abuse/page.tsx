import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { BrandMark } from '@/components/ui/BrandMark';
import { AbuseReportForm } from '@/features/abuse/AbuseReportForm';

export const metadata: Metadata = {
  title: 'Report Abuse — Zoiko Domains',
  description: 'Report phishing, malware, spam, fraud or other abuse involving a domain. No account needed.',
};

export default function AbusePage() {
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
            <Link href="/privacy" className="hover:text-[#171717]">
              Privacy Policy
            </Link>
            <Link href="/contact" className="hover:text-[#171717]">
              Contact
            </Link>
            <Link href="/abuse" className="font-semibold text-[#171717]">
              Report Abuse
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[920px] space-y-6 px-6 py-10">
        <div className="rounded-[14px] border border-[#e5e5e5] bg-white p-8 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
          <p className="font-[family-name:var(--font-mono)] text-[11.5px] font-medium uppercase tracking-[0.06em] text-[#4d7c0f]">
            Abuse Desk
          </p>
          <h1 className="mt-1.5 text-[28px] font-semibold tracking-[-0.02em] text-[#171717]">Report domain abuse</h1>
          <p className="mt-1.5 max-w-[680px] text-[14px] text-[#525252]">
            Use this form to report phishing, malware, spam, fraud, botnets, infringement or other illegal activity
            involving a domain or a website hosted on one. Include the full web address of the page. You do not need an account. Every report is reviewed by our abuse team, and you get a
            reference number by email.
          </p>
          <div className="mt-6">
            <AbuseReportForm />
          </div>
        </div>

        <div className="rounded-[14px] border border-[#e5e5e5] bg-white p-8 text-[13.5px] leading-[22px] text-[#404040]">
          <h2 className="text-[16px] font-semibold text-[#171717]">How we handle reports</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>We acknowledge every report by email and investigate it promptly.</li>
            <li>
              Reports from law enforcement, consumer protection and government agencies are reviewed within 24 hours.
            </li>
            <li>
              Where abuse is confirmed on a domain registered with us, we may contact the registrant and suspend, lock
              or delete the domain, as set out in our <Link href="/terms" className="underline">Terms of Service</Link>.
            </li>
            <li>
              Websites built with Zoiko can be taken offline immediately while we investigate.
            </li>
            <li>
              If the domain is not registered with us, we will tell you which registrar or host to contact where we can.
            </li>
          </ul>
          <p className="mt-3">
            You can also email{' '}
            <a href="mailto:abuse@zoikodomains.com" className="font-[family-name:var(--font-mono)] text-[#4d7c0f] hover:underline">
              abuse@zoikodomains.com
            </a>
            .
          </p>
        </div>
      </main>
    </div>
  );
}
