'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  AlertCircle,
  Headphones,
  Inbox,
  LifeBuoy,
  MessageSquarePlus,
  ShieldAlert,
} from 'lucide-react';
import { CreateSupportTicketSchema, type SupportTicketDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Loader } from '@/components/ui/Loader';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { createSupportTicket, listSupportTickets } from '@/lib/domain-api';

type SupportTab = 'center' | 'contact' | 'requests' | 'abuse';

function parseSupportTab(value: string | null): SupportTab {
  if (value === 'contact' || value === 'requests' || value === 'abuse') return value;
  return 'center';
}

function SupportContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab = parseSupportTab(searchParams.get('tab'));

  const { notify, refreshNotifications } = usePortal();

  const [tickets, setTickets] = useState<SupportTicketDto[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(true);

  // Contact Support form state
  const [category, setCategory] = useState<'domains' | 'billing' | 'dns' | 'transfers' | 'security' | 'abuse' | 'other'>('domains');
  const [domainName, setDomainName] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  async function loadTickets() {
    setTicketsLoading(true);
    try {
      setTickets(await listSupportTickets());
    } catch {
      // Keep UI responsive
    } finally {
      setTicketsLoading(false);
    }
  }

  useEffect(() => {
    void loadTickets();
  }, []);

  function selectTab(tab: SupportTab) {
    router.replace(tab === 'center' ? '/support' : `/support?tab=${tab}`, { scroll: false });
  }

  async function handleSubmitTicket(e: React.FormEvent, overrideCategory?: 'abuse') {
    e.preventDefault();
    const payload = {
      category: overrideCategory ?? category,
      domainName: domainName.trim() || undefined,
      subject: subject.trim(),
      message: message.trim(),
    };

    const parsed = CreateSupportTicketSchema.safeParse(payload);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!next[key]) next[key] = issue.message;
      }
      setFormErrors(next);
      return;
    }

    setSubmitting(true);
    try {
      const created = await createSupportTicket(parsed.data);
      setTickets((prev) => [created, ...prev]);
      setDomainName('');
      setSubject('');
      setMessage('');
      setFormErrors({});
      notify({
        type: 'success',
        message: `Support request submitted (${created.reference}).`,
      });
      await refreshNotifications();
      selectTab('requests');
    } catch (err) {
      notify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to submit support request',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-[#171717]">
          Help &amp; Support
        </h1>
        <p className="mt-0.5 text-[13px] text-[#525252]">
          Get help with domain registrations, renewals, account security, or submit a support or abuse report.
        </p>
      </div>

      {/* Sub-navigation Tabs */}
      <nav aria-label="Support sections" className="border-b border-[#e5e5e5]">
        <div className="-mb-px flex flex-wrap gap-2">
          {[
            { id: 'center' as const, label: 'Help Center', icon: LifeBuoy },
            { id: 'contact' as const, label: 'Contact Support', icon: MessageSquarePlus },
            { id: 'requests' as const, label: `My Support Requests (${tickets.length})`, icon: Inbox },
            { id: 'abuse' as const, label: 'Report Abuse', icon: ShieldAlert },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => selectTab(tab.id)}
                className={`inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-[13.5px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'border-[#181a15] text-[#171717]'
                    : 'border-transparent text-[#737373] hover:border-[#d4d4d8] hover:text-[#171717]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 ${isActive ? 'text-[#4d7c0f]' : 'text-[#737373]'}`}
                  strokeWidth={1.9}
                />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {activeTab === 'center' && (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <button
              type="button"
              onClick={() => selectTab('contact')}
              className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 text-left shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-[#65a30d] cursor-pointer"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#ecfccb] text-[#4d7c0f]">
                <Headphones className="h-4 w-4" strokeWidth={1.75} />
              </span>
              <h2 className="mt-3 text-[15px] font-semibold text-[#171717]">Contact Support</h2>
              <p className="mt-1 text-[13px] leading-[19px] text-[#525252]">
                Submit a ticket for domain, billing, DNS, or account questions, or email{' '}
                <span className="font-[family-name:var(--font-mono)] text-[#171717]">
                  support@zoikodomains.com
                </span>
                .
              </p>
            </button>

            <button
              type="button"
              onClick={() => selectTab('abuse')}
              className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 text-left shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-[#65a30d] cursor-pointer"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#fef3e2] text-[#9a5b13]">
                <ShieldAlert className="h-4 w-4" strokeWidth={1.75} />
              </span>
              <h2 className="mt-3 text-[15px] font-semibold text-[#171717]">Report Abuse</h2>
              <p className="mt-1 text-[13px] leading-[19px] text-[#525252]">
                Report phishing, malware, or DNS abuse directly or email{' '}
                <span className="font-[family-name:var(--font-mono)] text-[#171717]">
                  abuse@zoikodomains.com
                </span>
                .
              </p>
            </button>

            <Link
              href="/status"
              className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:border-[#65a30d]"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#ecfccb] text-[#4d7c0f]">
                <Activity className="h-4 w-4" strokeWidth={1.75} />
              </span>
              <h2 className="mt-3 text-[15px] font-semibold text-[#171717]">Service Status</h2>
              <p className="mt-1 text-[13px] leading-[19px] text-[#525252]">
                Check live API and platform health before troubleshooting an operation.
              </p>
            </Link>
          </div>

          <div className="flex items-start gap-3 rounded-[12px] border border-[#e5e5e5] bg-white p-4 text-[13px] text-[#525252]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#4d7c0f]" strokeWidth={1.75} />
            <p>
              Looking for recent order or operation updates? Check{' '}
              <Link href="/notifications" className="font-medium text-[#4d7c0f] hover:underline">
                Notifications
              </Link>{' '}
              or{' '}
              <Link href="/billing/orders" className="font-medium text-[#4d7c0f] hover:underline">
                Billing &amp; Orders
              </Link>
              .
            </p>
          </div>
        </>
      )}

      {activeTab === 'contact' && (
        <form
          onSubmit={(e) => void handleSubmitTicket(e)}
          className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
        >
          <div className="border-b border-[#eeeeee] pb-3">
            <h2 className="text-[16px] font-semibold text-[#171717]">Submit a Support Request</h2>
            <p className="mt-0.5 text-[12.5px] text-[#737373]">
              Our team responds to support requests at your account email address.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-[#171717]">
                Category
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as typeof category)}
                className="h-10 w-full rounded-[8px] border border-[#d4d4d4] bg-white px-3 text-[13.5px] text-[#171717]"
              >
                <option value="domains">Domains &amp; Registrations</option>
                <option value="billing">Billing &amp; Invoices</option>
                <option value="dns">DNS &amp; Nameservers</option>
                <option value="transfers">Domain Transfers</option>
                <option value="security">Account Security &amp; 2FA</option>
                <option value="other">General Question</option>
              </select>
            </div>
            <Input
              label="Related Domain (optional)"
              placeholder="example.com"
              value={domainName}
              onChange={(e) => setDomainName(e.target.value)}
            />
          </div>

          <Input
            label="Subject"
            placeholder="Brief summary of your question or issue"
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              setFormErrors((prev) => ({ ...prev, subject: '' }));
            }}
            error={formErrors.subject}
          />

          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-[#171717]">
              Description
            </label>
            <textarea
              rows={4}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                setFormErrors((prev) => ({ ...prev, message: '' }));
              }}
              placeholder="Include any domain name, order ID, or steps you already tried..."
              className="w-full rounded-[8px] border border-[#d4d4d4] bg-white p-3 text-[13.5px] text-[#171717] focus:border-[#181a15] focus:outline-none"
            />
            {formErrors.message && (
              <p className="mt-1 text-[12px] text-[#dc2626]">{formErrors.message}</p>
            )}
          </div>

          <div className="flex justify-end border-t border-[#eeeeee] pt-4">
            <Button type="submit" loading={submitting} loadingText="Submitting">
              Submit Support Request
            </Button>
          </div>
        </form>
      )}

      {activeTab === 'requests' && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eeeeee] pb-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#171717]">My Support Requests</h2>
              <p className="mt-0.5 text-[12.5px] text-[#737373]">
                Track tickets submitted from your workspace.
              </p>
            </div>
            <Button
              type="button"
              variant="primary"
              onClick={() => selectTab('contact')}
              className="h-9 px-3.5 text-[13px]"
            >
              New Request
            </Button>
          </div>

          {ticketsLoading ? (
            <Loader />
          ) : tickets.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-[14px] font-medium text-[#171717]">No support requests yet.</p>
              <p className="mt-1 text-[13px] text-[#737373]">
                When you submit a support or abuse report, it will appear here with its reference ID.
              </p>
            </div>
          ) : (
            <div className="mt-4 divide-y divide-[#f4f4f5]">
              {tickets.map((ticket) => (
                <div key={ticket.ticketId} className="space-y-1.5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-[family-name:var(--font-mono)] text-[12px] font-semibold text-[#4d7c0f]">
                        {ticket.reference}
                      </span>
                      <span className="text-[14px] font-semibold text-[#171717]">
                        {ticket.subject}
                      </span>
                    </div>
                    <span className="rounded-full bg-[#ecfccb] px-2.5 py-0.5 text-[11.5px] font-medium text-[#4d7c0f]">
                      {ticket.status}
                    </span>
                  </div>
                  <p className="text-[13px] text-[#525252]">{ticket.message}</p>
                  <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#737373]">
                    <span className="capitalize">Category: {ticket.category}</span>
                    {ticket.domainName && (
                      <span className="font-[family-name:var(--font-mono)]">
                        Domain: {ticket.domainName}
                      </span>
                    )}
                    <span>Submitted {new Date(ticket.createdAt).toLocaleString()}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {activeTab === 'abuse' && (
        <form
          id="abuse"
          onSubmit={(e) => void handleSubmitTicket(e, 'abuse')}
          className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 space-y-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
        >
          <div className="border-b border-[#eeeeee] pb-3">
            <h2 className="text-[16px] font-semibold text-[#171717]">Report Domain or DNS Abuse</h2>
            <p className="mt-0.5 text-[12.5px] text-[#737373]">
              Report phishing, malware, spam, or trademark abuse involving a domain managed on Zoiko Domains.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Reported Domain"
              placeholder="suspicious-domain.com"
              value={domainName}
              onChange={(e) => setDomainName(e.target.value)}
            />
            <Input
              label="Abuse Type / Subject"
              placeholder="e.g., Phishing website or malware distribution"
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                setFormErrors((prev) => ({ ...prev, subject: '' }));
              }}
              error={formErrors.subject}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-[#171717]">
              Evidence &amp; Details
            </label>
            <textarea
              rows={4}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                setFormErrors((prev) => ({ ...prev, message: '' }));
              }}
              placeholder="Provide affected URLs, timestamps, or relevant headers..."
              className="w-full rounded-[8px] border border-[#d4d4d4] bg-white p-3 text-[13.5px] text-[#171717] focus:border-[#181a15] focus:outline-none"
            />
            {formErrors.message && (
              <p className="mt-1 text-[12px] text-[#dc2626]">{formErrors.message}</p>
            )}
          </div>

          <div className="flex justify-end border-t border-[#eeeeee] pt-4">
            <Button type="submit" loading={submitting} loadingText="Submitting">
              Submit Abuse Report
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function SupportPage() {
  return (
    <PortalShell>
      <Suspense fallback={<Loader />}>
        <SupportContent />
      </Suspense>
    </PortalShell>
  );
}
