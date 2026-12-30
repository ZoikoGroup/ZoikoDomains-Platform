'use client';

import { Select } from '@/components/ui/ListSelect';
import { PageBackButton } from '@/components/ui/PageBackButton';
import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  ChevronLeft,
  AlertCircle,
  Headphones,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  CreateSupportTicketSchema,
  type AbuseReportDto,
  type SupportTicketDto,
  type TicketTimelineEventDto,
} from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Loader } from '@/components/ui/Loader';
import { ErrorState } from '@/components/ui/StateViews';
import { AbuseReportForm } from '@/features/abuse/AbuseReportForm';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import { createSupportTicket, listMyAbuseReports, listSupportTickets } from '@/lib/domain-api';

type SupportTab = 'center' | 'contact' | 'requests' | 'abuse';

interface SupportRequestItem {
  id: string;
  kind: 'support' | 'abuse';
  reference: string;
  title: string;
  body: string;
  category: string;
  domainName: string | null;
  status: string;
  adminNote: string | null;
  createdAt: string;
  timeline: TicketTimelineEventDto[];
}

function parseSupportTab(value: string | null): SupportTab {
  if (value === 'contact' || value === 'requests' || value === 'abuse') return value;
  return 'center';
}

function SupportContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab = parseSupportTab(searchParams.get('tab'));

  const { user, notify, refreshNotifications } = usePortal();

  const [tickets, setTickets] = useState<SupportTicketDto[]>([]);
  const [abuseReports, setAbuseReports] = useState<AbuseReportDto[]>([]);
  const [selectedRequest, setSelectedRequest] = useState<SupportRequestItem | null>(null);
  const [ticketsLoading, setTicketsLoading] = useState(true);
  const [ticketsError, setTicketsError] = useState<string | null>(null);

  // Contact Support form state
  const [category, setCategory] = useState<'domains' | 'billing' | 'dns' | 'transfers' | 'security' | 'abuse' | 'other'>('domains');
  const [domainName, setDomainName] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  async function loadTickets() {
    setTicketsLoading(true);
    setTicketsError(null);
    try {
      const [ticketRows, abuseRows] = await Promise.all([
        listSupportTickets(),
        listMyAbuseReports().catch(() => [] as AbuseReportDto[]),
      ]);
      setTickets(ticketRows);
      setAbuseReports(abuseRows);
    } catch (err) {
      setTicketsError(err instanceof Error ? err.message : 'Unable to load your support requests');
    } finally {
      setTicketsLoading(false);
    }
  }

  useEffect(() => {
    void loadTickets();
  }, []);

  useEffect(() => {
    if (!selectedRequest) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedRequest(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedRequest]);

  // Leaving the tab (tabs or sidebar links) closes any open ticket log.
  useEffect(() => {
    setSelectedRequest(null);
  }, [activeTab]);

  function selectTab(tab: SupportTab) {
    setSelectedRequest(null);
    router.push(tab === 'center' ? '/support' : `/support?tab=${tab}`, { scroll: false });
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
    <div className="mx-auto w-full max-w-[1100px] space-y-5 px-0 py-5 sm:px-6 sm:py-8">
      {!selectedRequest && (
      <div>
        <h1 className="flex items-center gap-2 text-[26px] font-semibold tracking-[-0.02em] text-[#171717]"><PageBackButton />Help &amp; Support</h1>
        <p className="mt-1 text-[14px] text-[#525252]">
          Get help with domain registrations, renewals, account security, or submit a support or abuse report.
        </p>
      </div>
      )}

      {/* Sub-navigation Tabs */}
      {!selectedRequest && (
      <nav className="flex flex-wrap gap-1 border-b border-[#e5e5e5]" aria-label="Support sections">
        {[
          { id: 'center' as const, label: 'Help Center' },
          { id: 'contact' as const, label: 'Contact Support' },
          { id: 'requests' as const, label: `My Support Requests (${tickets.length + abuseReports.length})` },
          { id: 'abuse' as const, label: 'Report Abuse' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => selectTab(tab.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-[13.5px] font-medium cursor-pointer ${
              activeTab === tab.id
                ? 'border-[#84cc16] text-[#171717]'
                : 'border-transparent text-[#737373] hover:text-[#171717]'
            }`}
          >
            {tab.label}
          </button>
        ))}
        <Link
          href="/report-issue"
          className="ml-auto -mb-px border-b-2 border-transparent px-3 py-2 text-[13.5px] font-medium text-[#4d7c0f] hover:text-[#3f6212] hover:underline"
        >
          Report a Bug / Issue
        </Link>
      </nav>
      )}

      {activeTab === 'requests' && selectedRequest && (
        <>
          <nav className="flex items-center gap-1 text-[13px] text-[#737373]" aria-label="Breadcrumb">
            <Link href="/support" className="hover:text-[#171717] hover:underline">
              Help &amp; Support
            </Link>
            <span>/</span>
            <button
              type="button"
              onClick={() => setSelectedRequest(null)}
              className="hover:text-[#171717] hover:underline cursor-pointer"
            >
              My Support Requests
            </button>
            <span>/</span>
            <span className="truncate text-[#171717]">{selectedRequest.reference}</span>
          </nav>

          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              aria-label="Back to My Support Requests"
              onClick={() => setSelectedRequest(null)}
              className="rounded-[8px] p-1.5 text-[#737373] hover:bg-[#f4f4f5] cursor-pointer"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#ecfccb] text-[18px] font-semibold uppercase text-[#3f6212]">
              {selectedRequest.title.slice(0, 1)}
            </span>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-[20px] font-semibold text-[#171717]">{selectedRequest.title}</h1>
              <p className="font-[family-name:var(--font-mono)] text-[13px] text-[#737373]">{selectedRequest.reference}</p>
            </div>
            <span className="rounded-full bg-[#ecfccb] px-2.5 py-0.5 text-[12px] font-semibold capitalize text-[#3f6212]">
              {selectedRequest.status.replace('_', ' ').toLowerCase()}
            </span>
          </div>

          <section className="divide-y divide-[#eeeeee] rounded-[12px] border border-[#e5e5e5] bg-white px-8 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
            <div className="grid gap-4 py-6 md:grid-cols-[220px_1fr]">
              <div>
                <h2 className="text-[14px] font-semibold text-[#171717]">Details</h2>
                <p className="mt-0.5 text-[13px] text-[#737373]">
                  Submitted {new Date(selectedRequest.createdAt).toLocaleDateString()}
                </p>
              </div>
              <dl className="grid grid-cols-[110px_1fr] gap-y-2 text-[13.5px]">
                <dt className="text-[#737373]">Reference</dt>
                <dd className="font-[family-name:var(--font-mono)] text-[#171717]">{selectedRequest.reference}</dd>
                <dt className="text-[#737373]">Category</dt>
                <dd className="capitalize text-[#171717]">{selectedRequest.category}</dd>
                {selectedRequest.domainName && (
                  <>
                    <dt className="text-[#737373]">Domain</dt>
                    <dd className="text-[#171717]">{selectedRequest.domainName}</dd>
                  </>
                )}
                <dt className="text-[#737373]">Submitted</dt>
                <dd className="text-[#171717]">{new Date(selectedRequest.createdAt).toLocaleString()}</dd>
              </dl>
            </div>

            <div className="grid gap-4 py-6 md:grid-cols-[220px_1fr]">
              <div>
                <h2 className="text-[14px] font-semibold text-[#171717]">Message</h2>
                <p className="mt-0.5 text-[13px] text-[#737373]">What you sent to our team.</p>
              </div>
              <div className="space-y-3">
                <div className="whitespace-pre-wrap rounded-[10px] border border-[#eeeeee] bg-[#fafafa] p-3.5 text-[13.5px] leading-[21px] text-[#404040]">
                  {selectedRequest.body}
                </div>
                {selectedRequest.adminNote && (
                  <div className="rounded-[10px] border border-[#d9e8c5] bg-[#f4f9ec] px-4 py-3 text-[13.5px] text-[#22301f]">
                    <span className="font-semibold text-[#3f6212]">Support response: </span>
                    {selectedRequest.adminNote}
                  </div>
                )}
              </div>
            </div>

            <div className="grid gap-4 py-6 md:grid-cols-[220px_1fr]">
              <div>
                <h2 className="text-[14px] font-semibold text-[#171717]">Activity log</h2>
                <p className="mt-0.5 text-[13px] text-[#737373]">Status and review history.</p>
              </div>
              <div className="overflow-x-auto rounded-[10px] border border-[#e5e5e5]">
                <table className="w-full min-w-[520px] text-left text-[13.5px]">
                  <thead>
                    <tr className="border-b border-[#e5e5e5] bg-[#fafafa] text-[12px] uppercase text-[#737373]">
                      <th className="px-3 py-2.5">Timestamp</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-3 py-2.5">Action</th>
                      <th className="px-3 py-2.5">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0f0f0] bg-white">
                    {selectedRequest.timeline.map((ev, idx) => (
                      <tr key={`${ev.timestamp}-${idx}`}>
                        <td className="px-3 py-2.5 font-[family-name:var(--font-mono)] text-[12.5px] text-[#525252]">
                          {new Date(ev.timestamp).toLocaleString()}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#ecfccb] px-2 py-0.5 text-[11.5px] font-medium text-[#4d7c0f]">
                            <ShieldCheck className="h-3 w-3" />
                            {ev.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-medium text-[#171717]">{ev.label}</td>
                        <td className="whitespace-pre-wrap px-3 py-2.5 text-[#525252]">{ev.note || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </>
      )}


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
              <label className="mb-1 block text-[13px] font-semibold leading-[18px] text-[#171717]">
                Category
              </label>
              <Select
                value={category}
                onChange={(e) => setCategory(e.target.value as typeof category)}
                className="h-9 w-full rounded-[6px] border border-[#e5e5e5] bg-white px-3 text-[13.5px] leading-[20px] text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] duration-150 hover:border-[#d4d4d4] focus:border-[#171717] focus:outline-none focus:ring-2 focus:ring-[#171717]/8"
              >
                <option value="domains">Domains &amp; Registrations</option>
                <option value="billing">Billing &amp; Invoices</option>
                <option value="dns">DNS &amp; Nameservers</option>
                <option value="transfers">Domain Transfers</option>
                <option value="security">Account Security &amp; 2FA</option>
                <option value="other">General Question</option>
              </Select>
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
            <label className="mb-1 block text-[13px] font-semibold leading-[18px] text-[#171717]">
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
              className="w-full rounded-[6px] border border-[#e5e5e5] bg-white px-3 py-2 text-[13.5px] leading-[20px] text-[#171717] placeholder:text-[#a3a3a3] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] duration-150 hover:border-[#d4d4d4] focus:border-[#171717] focus:outline-none focus:ring-2 focus:ring-[#171717]/8"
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

      {activeTab === 'requests' && !selectedRequest && (
        <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          {!selectedRequest && (
            <>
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
          ) : ticketsError ? (
            <ErrorState message={ticketsError} onRetry={() => void loadTickets()} />
          ) : tickets.length === 0 && abuseReports.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-[14px] font-medium text-[#171717]">No support requests yet.</p>
              <p className="mt-1 text-[13px] text-[#737373]">
                When you submit a support or abuse report, it will appear here with its reference ID.
              </p>
            </div>
          ) : (
            <div className="mt-4 divide-y divide-[#f4f4f5]">
              {[
                ...tickets.map((ticket) => ({
                  id: `sup-${ticket.ticketId}`,
                  kind: 'support' as const,
                  reference: ticket.reference,
                  title: ticket.subject,
                  body: ticket.message,
                  category: ticket.category,
                  domainName: ticket.domainName ?? null,
                  status: ticket.status,
                  adminNote: ticket.adminNote ?? null,
                  createdAt: ticket.createdAt,
                  timeline:
                    ticket.timeline && ticket.timeline.length > 0
                      ? ticket.timeline
                      : ([{ status: 'OPEN', label: 'Ticket raised', timestamp: ticket.createdAt }] satisfies TicketTimelineEventDto[]),
                })),
                ...abuseReports.map((report) => ({
                  id: `abu-${report.reportId}`,
                  kind: 'abuse' as const,
                  reference: report.reference,
                  title: `Abuse report · ${report.category}`,
                  body: report.description,
                  category: `abuse (${report.category})`,
                  domainName: report.domainName,
                  status: report.status,
                  adminNote: report.adminNote ?? null,
                  createdAt: report.createdAt,
                  timeline:
                    report.timeline && report.timeline.length > 0
                      ? report.timeline
                      : ([{ status: 'OPEN', label: 'Report raised', timestamp: report.createdAt }] satisfies TicketTimelineEventDto[]),
                })),
              ]
                .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
                .map((item) => (
                  <div key={item.id} className="py-3">
                    <button
                      type="button"
                      onClick={() => setSelectedRequest(item)}
                      className="w-full space-y-1.5 rounded-[8px] p-1 text-left transition-colors hover:bg-[#fafafa] cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-[family-name:var(--font-mono)] text-[12px] font-semibold text-[#4d7c0f]">
                            {item.reference}
                          </span>
                          <span className="text-[14px] font-semibold text-[#171717]">
                            {item.title}
                          </span>
                        </div>
                        <span className="rounded-full bg-[#ecfccb] px-2.5 py-0.5 text-[11.5px] font-medium text-[#4d7c0f]">
                          {item.status.replace('_', ' ')}
                        </span>
                      </div>
                      <p className="text-[13px] text-[#525252]">{item.body}</p>
                      {item.adminNote && (
                        <div className="rounded-[8px] border border-[#d9e8c5] bg-[#f4f9ec] px-3 py-2 text-[13px] text-[#22301f]">
                          <span className="font-semibold text-[#3f6212]">Support response: </span>
                          {item.adminNote}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#737373]">
                        <span className="capitalize">Category: {item.category}</span>
                        {item.domainName && (
                          <span className="font-[family-name:var(--font-mono)]">
                            Domain: {item.domainName}
                          </span>
                        )}
                        <span>Submitted {new Date(item.createdAt).toLocaleString()}</span>
                        <span className="font-medium text-[#4d7c0f]">View ticket log →</span>
                      </div>
                    </button>
                  </div>
                ))}
            </div>
          )}

            </>
          )}
        </section>
      )}

      {activeTab === 'abuse' && (
        <section
          id="abuse"
          className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
        >
          <div className="mb-4 border-b border-[#eeeeee] pb-3">
            <h2 className="text-[16px] font-semibold text-[#171717]">Report Domain or DNS Abuse</h2>
            <p className="mt-0.5 text-[12.5px] text-[#737373]">
              Report phishing, malware, spam, fraud or infringement involving any domain. Reports go straight to our
              abuse team; anyone can also use the public form at <a href="/abuse" className="underline">/abuse</a>.
            </p>
          </div>
          <AbuseReportForm defaultEmail={user.email} defaultName={user.displayName} />
        </section>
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
