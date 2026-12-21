'use client';

import { useState, type ChangeEvent, type FormEvent } from 'react';
import Link from 'next/link';
import { Bug, CheckCircle2, ArrowRight, ImagePlus, X } from 'lucide-react';

import { createSupportTicket } from '@/lib/domain-api';

const ISSUE_AREAS = [
  'Domain Search & Checkout',
  'DNS & Nameservers',
  'Billing & Refunds',
  'Email & Webmail',
  'Account & Login',
  'UI / Visual Bug',
  'Other',
] as const;

export default function ReportIssuePage() {
  const [title, setTitle] = useState('');
  const [area, setArea] = useState<string>(ISSUE_AREAS[0]);
  const [pageUrl, setPageUrl] = useState('');
  const [description, setDescription] = useState('');
  const [screenshotName, setScreenshotName] = useState<string | null>(null);
  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedTicketId, setSubmittedTicketId] = useState<string | null>(null);

  function handleScreenshotChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please select an image file (PNG, JPG, WebP, etc.).');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError('Screenshot must be 2 MB or smaller.');
      return;
    }
    setError(null);
    setScreenshotName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setScreenshotDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (title.trim().length < 3) {
      setError('Please enter a short title for the issue (at least 3 characters).');
      return;
    }
    if (description.trim().length < 10) {
      setError('Please describe what happened (at least 10 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const category =
        area === 'Billing & Refunds'
          ? ('billing' as const)
          : area === 'DNS & Nameservers'
            ? ('dns' as const)
            : ('other' as const);
      const formattedMessage = [
        `[Bug / Issue Report]`,
        `Area: ${area}`,
        pageUrl.trim() ? `Page / URL: ${pageUrl.trim()}` : null,
        screenshotName ? `Screenshot attached: ${screenshotName}` : null,
        '',
        description.trim(),
      ]
        .filter((line) => line !== null)
        .join('\n');

      const ticket = await createSupportTicket({
        subject: `[Bug] ${title.trim()}`,
        category,
        message: formattedMessage,
      });
      setSubmittedTicketId(ticket.ticketId);
      setTitle('');
      setPageUrl('');
      setDescription('');
      setScreenshotName(null);
      setScreenshotDataUrl(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit issue report.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#fafafa] px-4 py-10">
      <div className="mx-auto max-w-[720px] space-y-5">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-[#e5e5e5] bg-white px-3 py-1 text-[12px] font-medium text-[#525252]">
            <Bug className="h-3.5 w-3.5 text-[#4d7c0f]" />
            <span>Issue &amp; Bug Reporting</span>
          </div>
          <h1 className="mt-2 text-[22px] font-semibold tracking-[-0.015em] text-[#171717]">
            Report an Issue or Bug
          </h1>
          <p className="mt-1 text-[13.5px] text-[#525252]">
            Found something broken or unexpected? Send us the details and our team will investigate and follow up in your Support tickets.
          </p>
        </div>

        {submittedTicketId ? (
          <section className="rounded-[12px] border border-[#bbf7d0] bg-[#f0fdf4] p-6 space-y-3">
            <div className="flex items-center gap-2 text-[#15803d]">
              <CheckCircle2 className="h-5 w-5" />
              <h2 className="text-[16px] font-semibold">Issue report submitted</h2>
            </div>
            <p className="text-[13.5px] text-[#166534]">
              Thank you! Your report has been logged as ticket{' '}
              <span className="font-[family-name:var(--font-mono)] font-semibold">
                {submittedTicketId.slice(0, 8).toUpperCase()}
              </span>
              .
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href="/support"
                className="inline-flex items-center gap-1.5 rounded-[8px] bg-[#181a15] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#2b2e26]"
              >
                <span>View in Support</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <button
                type="button"
                onClick={() => setSubmittedTicketId(null)}
                className="rounded-[8px] border border-[#d4d4d4] bg-white px-4 py-2 text-[13px] font-medium text-[#171717] hover:bg-[#fafafa]"
              >
                Report another issue
              </button>
            </div>
          </section>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
          >
            {error && (
              <div className="rounded-[8px] border border-[#fecaca] bg-[#fef2f2] px-3.5 py-2.5 text-[13px] text-[#b91c1c]">
                {error}
              </div>
            )}

            <div>
              <label className="block text-[13px] font-medium text-[#171717]">
                Issue / Bug Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Checkout button stuck on loading"
                maxLength={140}
                required
                className="mt-1.5 w-full rounded-[8px] border border-[#e5e5e5] px-3 py-2 text-[13.5px] text-[#171717] focus:border-[#181a15] focus:outline-none"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-[13px] font-medium text-[#171717]">
                  Area
                </label>
                <select
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  className="mt-1.5 w-full rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-2 text-[13.5px] text-[#171717] focus:border-[#181a15] focus:outline-none"
                >
                  {ISSUE_AREAS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[#171717]">
                  Page / URL (optional)
                </label>
                <input
                  type="text"
                  value={pageUrl}
                  onChange={(e) => setPageUrl(e.target.value)}
                  placeholder="e.g., /checkout or /billing/orders"
                  maxLength={200}
                  className="mt-1.5 w-full rounded-[8px] border border-[#e5e5e5] px-3 py-2 text-[13.5px] text-[#171717] focus:border-[#181a15] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[13px] font-medium text-[#171717]">
                What happened? (Steps to reproduce)
              </label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={5}
                maxLength={4000}
                required
                placeholder="Describe what you were trying to do, what happened instead, and any error message you saw..."
                className="mt-1.5 w-full rounded-[8px] border border-[#e5e5e5] px-3 py-2 text-[13.5px] text-[#171717] focus:border-[#181a15] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[13px] font-medium text-[#171717]">
                Attach Screenshot (optional, max 2 MB)
              </label>
              <div className="mt-1.5 flex flex-wrap items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-3 py-2 text-[13px] font-medium text-[#171717] hover:bg-[#f0f0f0]">
                  <ImagePlus className="h-4 w-4 text-[#525252]" />
                  <span>{screenshotName ? 'Change screenshot' : 'Upload screenshot'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleScreenshotChange}
                    className="hidden"
                  />
                </label>
                {screenshotName && (
                  <div className="inline-flex items-center gap-2 rounded-[8px] border border-[#e5e5e5] bg-white px-3 py-1.5 text-[12.5px] text-[#525252]">
                    <span className="max-w-[200px] truncate">{screenshotName}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setScreenshotName(null);
                        setScreenshotDataUrl(null);
                      }}
                      className="text-[#737373] hover:text-[#171717]"
                      aria-label="Remove screenshot"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
              {screenshotDataUrl && (
                <img
                  src={screenshotDataUrl}
                  alt="Screenshot preview"
                  className="mt-2.5 max-h-40 rounded-[8px] border border-[#e5e5e5] object-contain"
                />
              )}
            </div>

            <div className="flex items-center justify-between pt-1">
              <Link href="/support" className="text-[13px] text-[#525252] hover:text-[#171717] hover:underline">
                Go to Support &amp; Tickets
              </Link>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-[8px] bg-[#181a15] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#2b2e26] disabled:opacity-60"
              >
                {submitting ? 'Submitting...' : 'Submit Issue Report'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
