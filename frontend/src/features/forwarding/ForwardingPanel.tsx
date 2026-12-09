'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock, Globe } from 'lucide-react';
import type { ForwardingStatusDto } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';
import { getForwardingStatus, setDomainParking, withReplaceConfirmation } from '@/lib/domain-dns-api';

/**
 * Forwarding status for one domain: parked page toggle, whether each forwarded host's DNS
 * reaches the forwarding server, and what to do by hand on other nameservers.
 * `version` changes whenever the redirect list changes, to reload the status.
 */
export function ForwardingPanel({
  domainId,
  domainName,
  version,
  onError,
  onChanged,
}: {
  domainId: string;
  domainName: string;
  version: string;
  onError: (message: string) => void;
  onChanged?: (message: string) => void;
}) {
  const [status, setStatus] = useState<ForwardingStatusDto | null>(null);
  const [busy, setBusy] = useState(false);
  // Callbacks from the parent change identity every render; keep the latest without reloading.
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const load = useCallback(async () => {
    try {
      setStatus(await getForwardingStatus(domainId));
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : 'Unable to load forwarding status');
    }
  }, [domainId]);

  useEffect(() => {
    void load();
  }, [load, version]);

  async function toggleParking(next: boolean) {
    setBusy(true);
    try {
      const result = await withReplaceConfirmation((replace) => setDomainParking(domainId, next, replace));
      if (result) {
        setStatus(result);
        onChanged?.(next ? `Parked page is on for ${domainName}.` : `Parked page is off for ${domainName}.`);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update parked page');
    } finally {
      setBusy(false);
    }
  }

  if (!status) return null;

  return (
    <div className="rounded-[10px] border border-[#e5e5e5] bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-[16px] font-semibold text-[#171717]">
            <Globe className="h-4 w-4 text-[#4d7c0f]" /> Parked page
          </h2>
          <p className="mt-0.5 max-w-[560px] text-[12.5px] text-[#525252]">
            Shows a clean &quot;this domain is registered&quot; page on {domainName} and www.{domainName} until you connect a
            website. Turning it off removes the records it added.
          </p>
        </div>
        <Button
          variant={status.parkingEnabled ? 'secondary' : 'primary'}
          loading={busy}
          loadingText="Saving"
          onClick={() => void toggleParking(!status.parkingEnabled)}
        >
          {status.parkingEnabled ? 'Turn off parked page' : 'Turn on parked page'}
        </Button>
      </div>

      {status.hosts.length > 0 && (
        <ul className="mt-4 divide-y divide-[#f0f0f0] border-t border-[#eeeeee] text-[13px]">
          {status.hosts.map((h) => (
            <li key={`${h.mode}-${h.host}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="font-[family-name:var(--font-mono)] text-[#171717]">
                {h.fqdn} <span className="text-[#737373]">→ {h.mode === 'PARKED' ? 'parked page' : h.target}</span>
              </span>
              {h.dnsReady ? (
                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#4d7c0f]">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Live
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#9a5b13]">
                  <Clock className="h-3.5 w-3.5" /> {status.managedDns && status.configured ? 'Updating DNS' : 'Needs DNS'}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {status.setupHint && (
        <p className="mt-3 rounded-[8px] bg-[#fffbeb] px-3 py-2 text-[12.5px] text-[#92400e]">{status.setupHint}</p>
      )}
      {status.managedDns && status.configured && status.hosts.length > 0 && (
        <p className="mt-3 text-[12px] text-[#737373]">
          DNS changes can take up to an hour to reach every network. HTTPS certificates are issued automatically on the first visit.
        </p>
      )}
    </div>
  );
}
