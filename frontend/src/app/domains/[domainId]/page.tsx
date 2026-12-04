'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, RotateCw, Shield } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { PortalShell, usePortal } from '@/features/portal/PortalShell';
import {
  createQuote,
  getManagedDomain,
  updateDomainSettings,
  type ManagedDomainDto,
} from '@/lib/domain-api';

function DomainDetailContent() {
  const params = useParams<{ domainId: string }>();
  const router = useRouter();
  const { refreshNotifications } = usePortal();

  const [domain, setDomain] = useState<ManagedDomainDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [renewing, setRenewing] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void getManagedDomain(params.domainId)
      .then((d) => {
        if (active) setDomain(d);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load domain');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [params.domainId]);

  async function toggleSetting(
    field: 'autoRenew' | 'registrarLock' | 'dnssecEnabled' | 'privacyEnabled',
  ) {
    if (!domain) return;
    setSavingKey(field);
    setError(null);
    try {
      const updated = await updateDomainSettings(domain.domainId, {
        [field]: !domain[field],
      });
      setDomain(updated);
      await refreshNotifications();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update setting');
    } finally {
      setSavingKey(null);
    }
  }

  async function handleRenewNow() {
    if (!domain) return;
    setRenewing(true);
    setError(null);
    try {
      const quote = await createQuote({
        domainName: domain.nameALabel,
        operation: 'RENEW',
        years: 1,
      });
      router.push(`/checkout/${quote.quoteId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to prepare renewal quote');
    } finally {
      setRenewing(false);
    }
  }

  if (loading) {
    return <p className="text-[14px] text-[#525252]">Loading domain details</p>;
  }

  if (!domain) {
    return (
      <div className="space-y-4">
        <div
          role="alert"
          className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          {error ?? 'Domain not found'}
        </div>
        <Link href="/domains" className="text-[13px] font-medium text-[#0a6662] hover:underline">
          Back to My domains
        </Link>
      </div>
    );
  }

  const controls: Array<{
    key: 'autoRenew' | 'registrarLock' | 'dnssecEnabled' | 'privacyEnabled';
    label: string;
    description: string;
    enabled: boolean;
  }> = [
    {
      key: 'registrarLock',
      label: 'Registrar transfer lock',
      description: 'Prevents unauthorized outbound domain transfers without explicit unlock.',
      enabled: domain.registrarLock,
    },
    {
      key: 'autoRenew',
      label: 'Auto-renewal',
      description: 'Automatically schedule renewal before registration expiration.',
      enabled: domain.autoRenew,
    },
    {
      key: 'dnssecEnabled',
      label: 'DNSSEC protection',
      description: 'Included cryptographic DNS authentication via authoritative providers.',
      enabled: domain.dnssecEnabled,
    },
    {
      key: 'privacyEnabled',
      label: 'Registration data redaction',
      description: 'Included privacy/redaction where permitted by registry policy.',
      enabled: domain.privacyEnabled,
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#e5e5e5] pb-4">
        <div>
          <Link
            href="/domains"
            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#525252] hover:text-[#171717]"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            Back to My domains
          </Link>
          <div className="mt-1.5 flex items-center gap-3">
            <h1 className="font-[family-name:var(--font-mono)] text-[22px] font-semibold text-[#171717]">
              {domain.nameULabel}
            </h1>
            <span className="rounded-full bg-[#e8f5f0] px-2.5 py-0.5 text-[12px] font-medium text-[#0a6662]">
              {domain.lifecycleState}
            </span>
          </div>
          <p className="mt-0.5 text-[13px] text-[#525252]">
            Sponsoring registrar: <span className="font-[family-name:var(--font-mono)] text-[#171717]">{domain.sponsorId ?? '—'}</span> · Sponsorship epoch:{' '}
            <span className="font-[family-name:var(--font-mono)] text-[#171717]">{domain.epoch ?? '—'}</span> · Expires:{' '}
            <span className="font-[family-name:var(--font-mono)] text-[#171717]">
              {domain.expiresAt ? new Date(domain.expiresAt).toLocaleDateString() : '—'}
            </span>
          </p>
        </div>

        <Button
          type="button"
          variant="primary"
          loading={renewing}
          loadingText="Preparing renewal"
          onClick={() => void handleRenewNow()}
          className="h-10 gap-2 px-4 text-[13.5px]"
        >
          <RotateCw className="h-4 w-4" strokeWidth={1.75} />
          Renew 1 year
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
        >
          {error}
        </div>
      )}

      <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        <div className="flex items-center gap-2 border-b border-[#eeeeee] pb-3.5">
          <Shield className="h-4 w-4 text-[#0a7c78]" strokeWidth={1.75} />
          <h2 className="text-[16px] font-semibold text-[#171717]">
            Security &amp; lifecycle controls
          </h2>
        </div>

        <div className="mt-4 divide-y divide-[#f4f4f5]">
          {controls.map((c) => (
            <div
              key={c.key}
              className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-1 last:pb-1"
            >
              <div>
                <div className="text-[14px] font-medium text-[#171717]">{c.label}</div>
                <p className="mt-0.5 text-[12.5px] text-[#525252]">{c.description}</p>
              </div>
              <Button
                type="button"
                variant={c.enabled ? 'primary' : 'secondary'}
                loading={savingKey === c.key}
                onClick={() => void toggleSetting(c.key)}
                className="h-9 min-w-[96px] px-3.5 text-[12.5px]"
              >
                {c.enabled ? 'Enabled' : 'Disabled'}
              </Button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function DomainDetailPage() {
  return (
    <PortalShell>
      <DomainDetailContent />
    </PortalShell>
  );
}
