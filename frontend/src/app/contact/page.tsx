import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { Activity, Building2, LifeBuoy, Mail, MapPin, ShieldAlert } from 'lucide-react';
import { BrandMark } from '@/components/ui/BrandMark';

export const metadata: Metadata = {
  title: 'Contact Us — Zoiko Domains',
  description: 'Contact Zoiko Domains (Zoiko Tech Inc.) support, billing, and abuse teams.',
};

export default function ContactPage() {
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
            <Link href="/contact" className="text-[#171717] font-semibold">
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

      <main className="mx-auto max-w-[920px] space-y-6 px-6 py-10">
        <div className="rounded-[14px] border border-[#e5e5e5] bg-white p-8 shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
          <p className="font-[family-name:var(--font-mono)] text-[11.5px] font-medium uppercase tracking-[0.06em] text-[#4d7c0f]">
            Get in Touch
          </p>
          <h1 className="mt-1.5 text-[28px] font-semibold tracking-[-0.02em] text-[#171717]">
            Contact Zoiko Domains
          </h1>
          <p className="mt-1.5 text-[14px] text-[#525252]">
            Operated by <strong>Zoiko Tech Inc.</strong> — Reach our domain support, billing, or abuse teams.
          </p>

          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-5">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#171717]">
                <Mail className="h-4 w-4 text-[#4d7c0f]" />
                <span>Customer Support &amp; Billing</span>
              </div>
              <p className="mt-1.5 text-[13px] text-[#525252]">
                For domain registrations, transfers, DNS, SSL, and billing receipts.
              </p>
              <a
                href="mailto:support@zoikodomains.com"
                className="mt-3 inline-block font-[family-name:var(--font-mono)] text-[13px] font-medium text-[#4d7c0f] hover:underline"
              >
                support@zoikodomains.com
              </a>
            </div>

            <div className="rounded-[10px] border border-[#e5e5e5] bg-[#fafafa] p-5">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#171717]">
                <ShieldAlert className="h-4 w-4 text-[#4d7c0f]" />
                <span>Abuse &amp; Legal Compliance</span>
              </div>
              <p className="mt-1.5 text-[13px] text-[#525252]">
                Report domain abuse, phishing, trademark notices, or legal inquiries.
              </p>
              <a
                href="mailto:abuse@zoikodomains.com"
                className="mt-3 inline-block font-[family-name:var(--font-mono)] text-[13px] font-medium text-[#4d7c0f] hover:underline"
              >
                abuse@zoikodomains.com
              </a>
              <Link
                href="/abuse"
                className="mt-3 ml-4 inline-block text-[13px] font-semibold text-[#171717] underline hover:text-[#4d7c0f]"
              >
                Use the report form →
              </Link>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#171717]">
                <Building2 className="h-4 w-4 text-[#525252]" />
                <span>United States Headquarters</span>
              </div>
              <p className="mt-1.5 text-[13px] leading-[20px] text-[#525252]">
                Zoiko Tech Inc.
                <br />
                1401 21st Street, Suite R
                <br />
                Sacramento, CA 95811, United States
              </p>
            </div>

            <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#171717]">
                <MapPin className="h-4 w-4 text-[#525252]" />
                <span>United Kingdom Office</span>
              </div>
              <p className="mt-1.5 text-[13px] leading-[20px] text-[#525252]">
                Zoiko Tech Inc. (UK)
                <br />
                167–169 Great Portland Street, 5th Floor
                <br />
                London W1W 5PF, United Kingdom
              </p>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-[#eeeeee] pt-5">
            <Link
              href="/support"
              className="inline-flex items-center gap-2 rounded-[8px] bg-[#D8EC36] px-4 py-2 text-[13px] font-semibold text-[#181a15] hover:bg-[#cbe028]"
            >
              <LifeBuoy className="h-4 w-4" />
              <span>Open a Support Ticket</span>
            </Link>
            <Link
              href="/status"
              className="inline-flex items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-4 py-2 text-[13px] font-medium text-[#171717] hover:bg-[#f4f4f5]"
            >
              <Activity className="h-4 w-4 text-[#4d7c0f]" />
              <span>View System Status</span>
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
