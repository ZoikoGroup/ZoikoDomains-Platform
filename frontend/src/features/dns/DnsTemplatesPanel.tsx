'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ClipboardCopy, ExternalLink } from 'lucide-react';
import { buildChangesPrompt, copyText } from '@/lib/dns-prompt';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import {
  applyDnsTemplate,
  listDnsTemplates,
  previewDnsTemplate,
  type DnsTemplateDto,
  type DnsTemplatePreviewDto,
} from '@/lib/domain-dns-api';

const ACTION_STYLE: Record<string, string> = {
  ADD: 'bg-[#ecfccb] text-[#4d7c0f]',
  UPDATE: 'bg-[#eff6ff] text-[#1d4ed8]',
  REMOVE: 'bg-[#fef3f2] text-[#dc2626]',
  KEEP: 'bg-[#f5f5f5] text-[#525252]',
};
const ACTION_LABEL: Record<string, string> = { ADD: 'Add', UPDATE: 'Update', REMOVE: 'Remove', KEEP: 'Already set' };

/** One-click DNS setups: pick a service, fill its values, review every change, apply. */
export function DnsTemplatesPanel({
  domainId,
  domainName,
  onApplied,
  onError,
}: {
  domainId: string;
  domainName: string;
  onApplied: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [templates, setTemplates] = useState<DnsTemplateDto[]>([]);
  const [selected, setSelected] = useState<DnsTemplateDto | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<DnsTemplatePreviewDto | null>(null);
  const [busy, setBusy] = useState<'preview' | 'apply' | null>(null);
  const [copied, setCopied] = useState(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const detailRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);

  // When a service is chosen, bring its (newly revealed) detail panel into view so the
  // user doesn't have to scroll down to find the form that just appeared below the cards.
  useEffect(() => {
    if (!selected) return;
    const el = detailRef.current;
    if (!el) return;
    const id = window.requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => window.cancelAnimationFrame(id);
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // After "Review changes", bring the proposed-changes table into view.
  useEffect(() => {
    if (!preview) return;
    const el = previewRef.current;
    if (!el) return;
    const id = window.requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(id);
  }, [preview]);

  useEffect(() => {
    listDnsTemplates()
      .then(setTemplates)
      .catch((err) => onErrorRef.current(err instanceof Error ? err.message : 'Unable to load templates'));
  }, []);

  useEffect(() => {
    setSelected(null);
    setPreview(null);
  }, [domainId]);

  function choose(t: DnsTemplateDto) {
    setSelected(t);
    setPreview(null);
    setValues(Object.fromEntries(t.params.map((p) => [p.key, p.defaultValue ?? ''])));
  }

  async function runPreview() {
    if (!selected) return;
    setBusy('preview');
    try {
      setPreview(await previewDnsTemplate(domainId, selected.id, values));
    } catch (err) {
      setPreview(null);
      onError(err instanceof Error ? err.message : 'Unable to preview changes');
    } finally {
      setBusy(null);
    }
  }

  async function runApply() {
    if (!selected || !preview) return;
    setBusy('apply');
    try {
      await applyDnsTemplate(domainId, selected.id, values, preview.needsConfirmation);
      onApplied(`${selected.name} set up for ${domainName}. DNS changes can take up to an hour to spread.`);
      setPreview(null);
      setSelected(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to apply template');
    } finally {
      setBusy(null);
    }
  }

  const changed = preview?.changes.filter((c) => c.action !== 'KEEP').length ?? 0;

  async function copyPrompt() {
    if (!selected || !preview) return;
    const text = buildChangesPrompt(domainName, selected.name, preview.changes, selected.docsUrl);
    if (await copyText(text)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      onError('Could not copy to the clipboard. Select the table and copy it manually.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
        <h2 className="text-[16px] font-semibold text-[#171717]">One-click setup</h2>
        <p className="mt-0.5 text-[12.5px] text-[#525252]">
          Connect {domainName} to a service. You see every change before anything is saved.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {templates.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => choose(t)}
              className={`rounded-[10px] border p-4 text-left transition-colors ${
                selected?.id === t.id ? 'border-[#65a30d] bg-[#f7fee7]' : 'border-[#e5e5e5] hover:bg-[#fafafa]'
              }`}
            >
              <span className="text-[11px] font-medium uppercase tracking-wide text-[#737373]">{t.category}</span>
              <div className="mt-0.5 text-[14.5px] font-semibold text-[#171717]">{t.name}</div>
              <p className="mt-1 text-[12px] leading-[17px] text-[#525252]">{t.description}</p>
            </button>
          ))}
        </div>
      </div>

      {selected && (
        <div ref={detailRef} className="scroll-mt-4 rounded-[10px] border border-[#e5e5e5] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold text-[#171717]">{selected.name}</h3>
            <a
              href={selected.docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#4d7c0f] hover:underline"
            >
              {selected.name} setup guide <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
          {selected.params.length > 0 && (
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              {selected.params.map((p) => (
                <div key={p.key}>
                  <Input
                    label={p.label}
                    placeholder={p.placeholder}
                    required={p.required}
                    value={values[p.key] ?? ''}
                    onChange={(e) => {
                      setValues((v) => ({ ...v, [p.key]: e.target.value }));
                      setPreview(null);
                    }}
                  />
                  <p className="mt-1 text-[11.5px] text-[#737373]">{p.help}</p>
                </div>
              ))}
            </div>
          )}
          <div className="mt-4">
            <Button variant="secondary" loading={busy === 'preview'} loadingText="Checking" onClick={() => void runPreview()}>
              Review changes
            </Button>
          </div>

          {preview && (
            <div ref={previewRef} className="mt-5 scroll-mt-4 border-t border-[#eeeeee] pt-4">
              {preview.externalNameservers && (
                <p className="mb-3 flex items-start gap-2 rounded-[8px] bg-[#fffbeb] px-3 py-2 text-[12.5px] text-[#92400e]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  This domain uses other nameservers, so these records only take effect if you copy them to that DNS provider.
                </p>
              )}
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#e5e5e5] text-[11.5px] uppercase tracking-wide text-[#737373]">
                    <th className="py-2 pr-3">Change</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">Host</th>
                    <th className="py-2 pr-3">Value</th>
                    <th className="py-2">Why</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f0f0f0]">
                  {preview.changes.map((c, i) => (
                    <tr key={i}>
                      <td className="py-2 pr-3">
                        <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium ${ACTION_STYLE[c.action]}`}>
                          {ACTION_LABEL[c.action]}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-[family-name:var(--font-mono)]">{c.type}</td>
                      <td className="py-2 pr-3 font-[family-name:var(--font-mono)]">{c.name}</td>
                      <td className="max-w-[320px] break-all py-2 pr-3 font-[family-name:var(--font-mono)] text-[12.5px]">
                        {c.priority !== null && c.type === 'MX' ? `${c.priority} ` : ''}
                        {c.value}
                        {c.previousValue && <div className="text-[#a3a3a3] line-through">{c.previousValue}</div>}
                      </td>
                      <td className="py-2 text-[12.5px] text-[#525252]">{c.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(preview.redirectsRemoved.length > 0 || preview.parkingTurnedOff) && (
                <ul className="mt-3 list-disc space-y-1 pl-5 text-[12.5px] text-[#dc2626]">
                  {preview.redirectsRemoved.map((r) => (
                    <li key={r.redirectId}>
                      Removes the redirect {r.sourceHost === '@' ? domainName : `${r.sourceHost}.${domainName}`} → {r.targetUrl}
                    </li>
                  ))}
                  {preview.parkingTurnedOff && <li>Turns off the parked page</li>}
                </ul>
              )}
              <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
                <Button
                  variant="secondary"
                  onClick={() => void copyPrompt()}
                  title="Copy these changes as instructions for your team, IT provider or an AI assistant"
                >
                  {copied ? <Check className="h-4 w-4" /> : <ClipboardCopy className="h-4 w-4" />}
                  {copied ? 'Copied' : 'Copy as prompt'}
                </Button>
                {preview.needsConfirmation && (
                  <span className="text-[12.5px] font-medium text-[#dc2626]">Items marked Remove will be deleted.</span>
                )}
                <Button loading={busy === 'apply'} loadingText="Applying" disabled={changed === 0} onClick={() => void runApply()}>
                  {changed === 0 ? 'Already set up' : preview.needsConfirmation ? `Replace and apply ${changed} changes` : `Apply ${changed} changes`}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
