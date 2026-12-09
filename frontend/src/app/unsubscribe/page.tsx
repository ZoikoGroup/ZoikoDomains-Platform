'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { UNSUBSCRIBE_CATEGORY_LABELS, type UnsubscribeCategory } from '@zoiko/shared';
import { BrandMark } from '@/components/ui/BrandMark';

type State =
  | { kind: 'loading' }
  | { kind: 'invalid'; message: string }
  | { kind: 'confirm'; category: UnsubscribeCategory }
  | { kind: 'done'; category: UnsubscribeCategory };

async function readProblem(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { detail?: string } | null;
  return body?.detail ?? 'This unsubscribe link is invalid.';
}

/**
 * Public page behind the "Unsubscribe" link in optional emails. Opening the link only shows
 * what will be turned off (mail scanners pre-open links); the click confirms it. Mail apps
 * that support one-click unsubscribe skip this page and POST to the API directly.
 */
function UnsubscribeContent() {
  const token = useSearchParams().get('token') ?? '';
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) {
      setState({ kind: 'invalid', message: 'This unsubscribe link is incomplete.' });
      return;
    }
    void fetch(`/api/v1/email/unsubscribe?token=${encodeURIComponent(token)}`, { cache: 'no-store' }).then(async (res) => {
      if (!res.ok) return setState({ kind: 'invalid', message: await readProblem(res) });
      const data = (await res.json()) as { category: UnsubscribeCategory };
      setState({ kind: 'confirm', category: data.category });
    });
  }, [token]);

  async function confirm(all: boolean) {
    setBusy(true);
    try {
      // "all" needs its own signed token, so the server derives it from this one's owner.
      const res = await fetch(`/api/v1/email/unsubscribe?token=${encodeURIComponent(token)}${all ? '&scope=all' : ''}`, {
        method: 'POST',
      });
      if (!res.ok) return setState({ kind: 'invalid', message: await readProblem(res) });
      const data = (await res.json()) as { category: UnsubscribeCategory };
      setState({ kind: 'done', category: data.category });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-[520px] rounded-[12px] border border-[#e5e5e5] bg-white p-8">
      {state.kind === 'loading' && <p className="text-[14px] text-[#525252]">Checking your link…</p>}

      {state.kind === 'invalid' && (
        <>
          <h1 className="text-[20px] font-semibold">Link not valid</h1>
          <p className="mt-2 text-[14px] text-[#525252]">{state.message}</p>
          <p className="mt-4 text-[14px] text-[#525252]">
            You can turn emails on or off any time in{' '}
            <Link href="/account?tab=notifications" className="font-medium text-[#4d7c0f] underline">
              Account settings
            </Link>
            .
          </p>
        </>
      )}

      {state.kind === 'confirm' && (
        <>
          <h1 className="text-[20px] font-semibold">Unsubscribe</h1>
          <p className="mt-2 text-[14px] text-[#525252]">
            Stop receiving <strong>{UNSUBSCRIBE_CATEGORY_LABELS[state.category]}</strong> from Zoiko Domains?
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void confirm(false)}
              className="rounded-[8px] bg-[#181a15] px-4 py-2 text-[13.5px] font-semibold text-[#D8EC36] disabled:opacity-60"
            >
              Unsubscribe
            </button>
            {state.category !== 'all' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void confirm(true)}
                className="rounded-[8px] border border-[#d4d4d4] px-4 py-2 text-[13.5px] font-medium text-[#171717] disabled:opacity-60"
              >
                Unsubscribe from all optional emails
              </button>
            )}
          </div>
          <p className="mt-5 text-[12.5px] text-[#737373]">
            Security alerts, receipts, renewal and expiry notices and legally required registrant emails are always sent
            while you have an account.
          </p>
        </>
      )}

      {state.kind === 'done' && (
        <>
          <h1 className="text-[20px] font-semibold">You&apos;re unsubscribed</h1>
          <p className="mt-2 text-[14px] text-[#525252]">
            You will no longer receive {UNSUBSCRIBE_CATEGORY_LABELS[state.category]}. It can take up to 48 hours for
            emails already queued.
          </p>
          <p className="mt-4 text-[14px] text-[#525252]">
            Changed your mind? Turn them back on in{' '}
            <Link href="/account?tab=notifications" className="font-medium text-[#4d7c0f] underline">
              Account settings
            </Link>
            .
          </p>
        </>
      )}
    </div>
  );
}

export default function UnsubscribePage() {
  return (
    <div className="min-h-screen bg-[#f4f5f4] px-6 py-16 text-[#171717]">
      <div className="mb-8 flex justify-center">
        <Link href="/">
          <BrandMark size="sm" />
        </Link>
      </div>
      <Suspense fallback={null}>
        <UnsubscribeContent />
      </Suspense>
    </div>
  );
}
