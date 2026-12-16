'use client';

import { Select } from '@/components/ui/ListSelect';
import React, { useState } from 'react';
import { ABUSE_CATEGORIES, type AbuseCategory } from '@zoiko/shared';

const fieldCls =
  'mt-1 w-full rounded-[8px] border border-[#d4d4d4] bg-white px-3 py-2 text-[13.5px] text-[#171717] focus:border-[#65a30d] focus:outline-none';

/** Public abuse report form: works without an account. */
export function AbuseReportForm({ defaultEmail = '', defaultName = '' }: { defaultEmail?: string; defaultName?: string } = {}) {
  const [domainName, setDomainName] = useState('');
  const [category, setCategory] = useState<AbuseCategory>('phishing');
  const [description, setDescription] = useState('');
  const [evidence, setEvidence] = useState('');
  const [reporterName, setReporterName] = useState(defaultName);
  const [reporterEmail, setReporterEmail] = useState(defaultEmail);
  const [lawEnforcement, setLawEnforcement] = useState(false);
  const [website, setWebsite] = useState(''); // honeypot
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/abuse-reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domainName,
          category,
          description,
          evidenceUrls: evidence
            .split(/\s+/)
            .map((s) => s.trim())
            .filter(Boolean),
          reporterName: reporterName || undefined,
          reporterEmail,
          reporterType: lawEnforcement ? 'law_enforcement' : 'public',
          website: website || undefined,
        }),
      });
      const body = (await res.json().catch(() => null)) as
        | { reference?: string; detail?: string }
        | null;
      if (!res.ok) {
        // Validation errors read "field: message; ...": show the first message only.
        const first = body?.detail?.split('; ')[0]?.replace(/^[\w.]+: /, '');
        throw new Error(first || 'Could not send your report. Please try again.');
      }
      setReference(body?.reference ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your report. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (reference) {
    return (
      <div className="rounded-[10px] border border-[#d9f99d] bg-[#f7fee7] p-5">
        <p className="text-[15px] font-semibold text-[#171717]">Report received</p>
        <p className="mt-1 text-[13.5px] text-[#404040]">
          Your reference is <strong className="font-[family-name:var(--font-mono)]">{reference}</strong>. We have emailed you a
          copy. Our abuse team reviews every report and will contact you if we need more information.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-[12.5px] font-medium text-[#404040]">
          Domain name *
          <input
            className={fieldCls}
            value={domainName}
            onChange={(e) => setDomainName(e.target.value)}
            placeholder="example.com"
            required
            maxLength={253}
          />
        </label>
        <label className="text-[12.5px] font-medium text-[#404040]">
          Type of abuse *
          <Select className={fieldCls} value={category} onChange={(e) => setCategory(e.target.value as AbuseCategory)}>
            {Object.entries(ABUSE_CATEGORIES).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <label className="block text-[12.5px] font-medium text-[#404040]">
        What is happening? *
        <textarea
          className={`${fieldCls} min-h-[120px]`}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe the abuse, when you saw it, and who is affected."
          required
          minLength={20}
          maxLength={5000}
        />
      </label>
      <label className="block text-[12.5px] font-medium text-[#404040]">
        Evidence links (one per line, up to 10)
        <textarea
          className={`${fieldCls} min-h-[70px] font-[family-name:var(--font-mono)] text-[12.5px]`}
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
          placeholder="https://example.com/fake-login"
        />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-[12.5px] font-medium text-[#404040]">
          Your name
          <input className={fieldCls} value={reporterName} onChange={(e) => setReporterName(e.target.value)} maxLength={120} />
        </label>
        <label className="text-[12.5px] font-medium text-[#404040]">
          Your email *
          <input
            type="email"
            className={fieldCls}
            value={reporterEmail}
            onChange={(e) => setReporterEmail(e.target.value)}
            required
            maxLength={254}
          />
        </label>
      </div>
      {/* Honeypot: hidden from people, filled in by bots. */}
      <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
        <label>
          Website
          <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </label>
      </div>
      <label className="flex items-start gap-2 text-[13px] text-[#404040]">
        <input type="checkbox" className="mt-0.5" checked={lawEnforcement} onChange={(e) => setLawEnforcement(e.target.checked)} />
        <span>I am reporting on behalf of a law enforcement, consumer protection or government agency.</span>
      </label>
      {error && <p className="text-[13px] text-[#b91c1c]">{error}</p>}
      <button
        type="submit"
        disabled={busy}
        className="rounded-[8px] bg-[#181a15] px-4 py-2 text-[13px] font-semibold text-[#D8EC36] hover:bg-[#2a2d24] disabled:opacity-50"
      >
        {busy ? 'Sending…' : 'Send report'}
      </button>
      <p className="text-[12px] text-[#737373]">
        We use the details you give here only to investigate this report. See our{' '}
        <a href="/privacy#abuse-reports" className="underline">
          Privacy Policy
        </a>
        .
      </p>
    </form>
  );
}
