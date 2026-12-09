'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Mail, Monitor, Smartphone } from 'lucide-react';
import { BrandMark } from '@/components/ui/BrandMark';
import { Loader } from '@/components/ui/Loader';
import { ThemeToggle } from '@/components/ThemeProvider';

interface EmailTemplatePreviewDto {
  id: 'L1' | 'L2' | 'L3' | 'L4' | 'L5' | 'L6';
  name: string;
  subject: string;
  html: string;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

export default function EmailPreviewPage() {
  const [templates, setTemplates] = useState<EmailTemplatePreviewDto[]>([]);
  const [selectedId, setSelectedId] = useState<string>('L1');
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`${API_BASE}/email-templates/preview`, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error('Unable to load email template previews');
        return (await res.json()) as { templates: EmailTemplatePreviewDto[] };
      })
      .then((data) => {
        if (!active) return;
        setTemplates(data.templates);
        if (data.templates[0]) setSelectedId(data.templates[0].id);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load previews');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const current = templates.find((t) => t.id === selectedId) ?? templates[0];

  return (
    <div className="min-h-screen bg-[#f4f5f4] text-[#171717]">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[#e5e5e5] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-5 sm:px-8">
          <div className="flex items-center gap-3">
            <Link href="/overview" className="flex items-center">
              <BrandMark size="sm" />
            </Link>
            <span className="hidden rounded-full bg-[#ecfccb] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#4d7c0f] sm:inline-flex">
              Email Templates (L1–L6)
            </span>
          </div>

          <div className="flex items-center gap-4 text-[13px] font-medium">
            <Link href="/docs" className="text-[#525252] hover:text-[#171717]">
              Docs
            </Link>
            <ThemeToggle />
            <Link
              href="/overview"
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[#D8EC36] px-4 text-[13px] font-semibold text-[#181a15] hover:bg-[#cbe028]"
            >
              <span>Open Portal</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-5 px-5 py-8 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.015em] text-[#171717]">
              Zoiko Domains Email Templates (L1–L6)
            </h1>
            <p className="mt-0.5 text-[13px] text-[#525252]">
              Live preview rendered directly from the backend EmailService (`L1`–`L6` wireframe layouts).
            </p>
          </div>

          <div className="flex items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white p-1">
            <button
              type="button"
              onClick={() => setViewport('desktop')}
              className={`inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[12.5px] font-medium cursor-pointer ${
                viewport === 'desktop'
                  ? 'bg-[#D8EC36] font-semibold text-[#181a15]'
                  : 'text-[#525252] hover:bg-[#f4f4f5]'
              }`}
            >
              <Monitor className="h-3.5 w-3.5" />
              Desktop
            </button>
            <button
              type="button"
              onClick={() => setViewport('mobile')}
              className={`inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-[12.5px] font-medium cursor-pointer ${
                viewport === 'mobile'
                  ? 'bg-[#D8EC36] font-semibold text-[#181a15]'
                  : 'text-[#525252] hover:bg-[#f4f4f5]'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              Mobile
            </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-[10px] border border-[#dc2626]/25 bg-[#dc2626]/[0.05] px-4 py-3 text-[13px] text-[#dc2626]"
          >
            {error}
          </div>
        )}

        {loading ? (
          <Loader />
        ) : (
          <div className="grid gap-6 lg:grid-cols-[290px_1fr]">
            {/* Layout Selector */}
            <aside className="space-y-1.5 rounded-[12px] border border-[#e5e5e5] bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)] h-fit">
              <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#737373]">
                Layouts
              </div>
              {templates.map((tpl) => {
                const active = current?.id === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setSelectedId(tpl.id)}
                    className={`flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2.5 text-left text-[13px] transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#ecfccb] font-semibold text-[#4d7c0f]'
                        : 'text-[#525252] hover:bg-[#f4f4f5] hover:text-[#171717]'
                    }`}
                  >
                    <Mail className="h-4 w-4 shrink-0" strokeWidth={1.85} />
                    <span className="truncate">{tpl.name}</span>
                  </button>
                );
              })}
            </aside>

            {/* Preview Frame */}
            {current && (
              <section className="rounded-[12px] border border-[#e5e5e5] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#eeeeee] pb-3">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#737373]">
                      Subject Line
                    </div>
                    <div className="mt-0.5 text-[14px] font-semibold text-[#171717]">
                      {current.subject}
                    </div>
                  </div>
                  <span className="rounded-full bg-[#f4f4f5] px-3 py-1 font-[family-name:var(--font-mono)] text-[11.5px] font-medium text-[#525252]">
                    {current.id}
                  </span>
                </div>

                <div className="flex justify-center rounded-[10px] border border-[#eeeeee] bg-[#f4f5f4] p-4">
                  <iframe
                    title={`${current.name} preview`}
                    srcDoc={current.html}
                    className="rounded-[8px] border border-[#e5e5e5] bg-white shadow-sm transition-all duration-200"
                    style={{
                      width: viewport === 'mobile' ? '375px' : '100%',
                      maxWidth: viewport === 'mobile' ? '375px' : '640px',
                      height: '620px',
                    }}
                  />
                </div>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
