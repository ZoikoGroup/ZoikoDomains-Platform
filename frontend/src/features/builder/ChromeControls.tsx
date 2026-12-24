'use client';

import React, { useEffect, useRef, useState } from 'react';
import { LayoutTemplate, PanelTop, Plus, Trash2 } from 'lucide-react';
import {
  STARTER_FOOTER_LAYOUTS,
  STARTER_HEADER_LAYOUTS,
  starterChromeModel,
  type StarterChromeLink,
  type StarterPageContent,
} from '@zoiko/shared';
import { removeLayout, setHero, STARTER_HERO_LABELS, STARTER_HERO_VARIANTS } from './layout';
import { chromeOf, FOOTER_LAYOUT_LABELS, HEADER_LAYOUT_LABELS, patchFooter, patchHeader, removeChrome, withChrome } from './chrome';

const labelClass = 'mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400';
const chip = (on: boolean) =>
  `rounded-full border px-2.5 py-1 text-xs transition ${
    on
      ? 'border-neutral-900 bg-neutral-900 text-white dark:border-[#D8EC36] dark:bg-[#D8EC36] dark:text-[#171717]'
      : 'border-neutral-200 text-neutral-700 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-300'
  }`;

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-neutral-900" />
      {label}
    </label>
  );
}

const SOCIAL_PLATFORMS = [
  ['instagram', 'Instagram', 'https://instagram.com/...'],
  ['facebook', 'Facebook', 'https://facebook.com/...'],
  ['email', 'Email', 'you@example.com'],
  ['linkedin', 'LinkedIn', 'https://linkedin.com/in/...'],
  ['x', 'X (Twitter)', 'https://x.com/...'],
  ['youtube', 'YouTube', 'https://youtube.com/@...'],
  ['whatsapp', 'WhatsApp', 'https://wa.me/15551234567'],
  ['github', 'GitHub', 'https://github.com/...'],
] as const;

function LinkListEditor({
  title,
  links,
  isCustom,
  onChange,
  onReset,
}: {
  title: string;
  links: StarterChromeLink[];
  isCustom: boolean;
  onChange: (next: StarterChromeLink[]) => void;
  onReset: () => void;
}) {
  return (
    <div className="space-y-1.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/40">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">{title}</span>
        <div className="flex items-center gap-2">
          {isCustom && (
            <button
              type="button"
              onClick={onReset}
              className="text-[11px] text-neutral-500 hover:text-neutral-800 hover:underline dark:text-neutral-400 dark:hover:text-neutral-200"
            >
              Reset auto
            </button>
          )}
          {links.length < 8 && (
            <button
              type="button"
              onClick={() => onChange([...links, { label: 'New Link', href: '#contact' }])}
              className="inline-flex items-center gap-0.5 text-[11px] font-medium text-neutral-700 hover:text-neutral-950 dark:text-neutral-300 dark:hover:text-white"
            >
              <Plus className="h-3 w-3" /> Add
            </button>
          )}
        </div>
      </div>
      {links.map((item, idx) => (
        <div key={idx} className="flex items-center gap-1.5">
          <input
            type="text"
            maxLength={40}
            value={item.label}
            placeholder="Label"
            onChange={(e) => {
              const label = e.target.value.replace(/[<>]/g, '');
              onChange(links.map((l, i) => (i === idx ? { ...l, label } : l)));
            }}
            className="w-1/2 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
          />
          <input
            type="text"
            maxLength={240}
            value={item.href}
            placeholder="#section or https://..."
            onChange={(e) => {
              const href = e.target.value.replace(/[<>]/g, '');
              onChange(links.map((l, i) => (i === idx ? { ...l, href } : l)));
            }}
            className="w-1/2 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
          />
          <button
            type="button"
            aria-label="Remove link"
            onClick={() => onChange(links.filter((_, i) => i !== idx))}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-200/70 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

/** The page's header and footer. Free manual edits, like the other controls. */
export function ChromeControls({
  draft,
  onChange,
  focus,
  footerPart,
  onBackToFooter,
}: {
  draft: StarterPageContent;
  onChange: (next: StarterPageContent) => void;
  focus?: 'header' | 'footer';
  footerPart?: 'brand' | 'explore' | 'contact' | 'follow' | 'copyright';
  onBackToFooter?: () => void;
}) {
  const brandRef = useRef<HTMLDivElement>(null);
  const exploreRef = useRef<HTMLDivElement>(null);
  const contactRef = useRef<HTMLDivElement>(null);
  const followRef = useRef<HTMLDivElement>(null);
  const copyrightRef = useRef<HTMLLabelElement>(null);

  useEffect(() => {
    const map = {
      brand: brandRef.current,
      explore: exploreRef.current,
      contact: contactRef.current,
      follow: followRef.current,
      copyright: copyrightRef.current,
    };
    const el = footerPart ? map[footerPart] : null;
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [footerPart]);
  if (!draft.chrome) {
    return (
      <div className="space-y-2 border-t border-neutral-200 pt-3 dark:border-neutral-800">
        <span className="flex items-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
          <PanelTop className="h-3.5 w-3.5" /> {focus === 'header' ? 'Header' : focus === 'footer' ? 'Footer' : 'Header & footer'}
        </span>
        <p className="m-0 text-xs text-neutral-500 dark:text-neutral-400">
          This page uses the original one-line header and footer. Switch to a header with a menu and a footer with your contact details and social links.
        </p>
        <button
          type="button"
          onClick={() => onChange(withChrome(draft, chromeOf(draft)))}
          className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-800 hover:border-neutral-500 dark:border-neutral-700 dark:text-neutral-200"
        >
          Add header &amp; footer
        </button>
      </div>
    );
  }
  const { header, footer } = draft.chrome;
  const resolved = starterChromeModel(draft);
  const socialIdx = draft.sections.findIndex((s) => s.kind === 'social_links');
  const socialLines = socialIdx >= 0 ? draft.sections[socialIdx]!.body.split(/\r?\n/).filter(Boolean) : [];
  const updateSocialLink = (plat: string, rawVal: string) => {
    const val = rawVal.trim();
    const nextLines = socialLines.filter((l) => !l.toLowerCase().startsWith(`${plat}|`));
    if (val) nextLines.push(`${plat}|${val}`);
    const body = nextLines.join('\n').slice(0, 400);
    let nextSections = draft.sections;
    if (socialIdx >= 0) {
      nextSections = draft.sections.map((s, idx) => (idx === socialIdx ? { ...s, body } : s));
    } else if (val && draft.sections.length < 24) {
      nextSections = [...draft.sections, { kind: 'social_links', icon: 'spark', title: 'Follow Us', body, placement: 'after_contact' }];
    }
    const nextDraft = val && !footer.social ? patchFooter(draft, { social: true }) : draft;
    onChange({ ...nextDraft, sections: nextSections });
  };
  const intakeContact = {
    phone: draft.intake?.contact?.phone ?? '',
    address: draft.intake?.contact?.address ?? '',
    hours: draft.intake?.contact?.hours ?? '',
  };
  const patchIntakeContact = (patch: Partial<{ phone: string; address: string; hours: string }>) => {
    const nextContact = { ...intakeContact, ...patch };
    onChange({
      ...draft,
      intake: { version: 1, answers: draft.intake?.answers ?? [], ...draft.intake, contact: nextContact },
    });
  };

  const partLabels: Record<NonNullable<typeof footerPart>, string> = {
    brand: 'Footer: Brand & About',
    explore: 'Footer: Explore Links',
    contact: 'Footer: Contact Details',
    follow: 'Footer: Social Links',
    copyright: 'Footer: Copyright Line',
  };

  return (
    <div className="space-y-3 border-t border-neutral-200 pt-3 dark:border-neutral-800" data-testid="chrome-controls">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
          <PanelTop className="h-3.5 w-3.5" />{' '}
          {footerPart
            ? partLabels[footerPart]
            : focus === 'header'
              ? 'Header Settings'
              : focus === 'footer'
                ? 'Footer Settings'
                : 'Header & footer'}
        </span>
        {footerPart && onBackToFooter ? (
          <button
            type="button"
            onClick={onBackToFooter}
            className="text-xs font-medium text-neutral-600 hover:underline dark:text-neutral-400"
          >
            ← All Footer Settings
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onChange(removeChrome(draft))}
            className="text-xs font-medium text-neutral-600 hover:underline dark:text-neutral-400"
          >
            Use the original
          </button>
        )}
      </div>

      {focus !== 'footer' && (
        <div className="space-y-2.5">
          <div>
            <span className={labelClass}>Header</span>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {STARTER_HEADER_LAYOUTS.map((l) => (
                <button key={l} type="button" className={chip(header.layout === l)} onClick={() => onChange(patchHeader(draft, { layout: l }))}>
                  {HEADER_LAYOUT_LABELS[l]}
                </button>
              ))}
            </div>
            <div className="grid gap-1.5">
              <Check label="Show a menu" checked={header.menu} onChange={(on) => onChange(patchHeader(draft, { menu: on }))} />
              <Check label="Show the main button" checked={header.button} onChange={(on) => onChange(patchHeader(draft, { button: on }))} />
              <Check label="Keep it at the top while scrolling" checked={header.sticky} onChange={(on) => onChange(patchHeader(draft, { sticky: on }))} />
            </div>
          </div>

          {header.menu && (
            <LinkListEditor
              title="Menu Links"
              links={header.menuLinks ?? resolved?.header.menu ?? []}
              isCustom={Boolean(header.menuLinks)}
              onChange={(menuLinks) => onChange(patchHeader(draft, { menuLinks }))}
              onReset={() => onChange(patchHeader(draft, { menuLinks: undefined }))}
            />
          )}

          {header.button && (
            <div className="space-y-1.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/40">
              <div className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Header Button</div>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  maxLength={40}
                  value={header.buttonLabel ?? draft.ctaLabel ?? ''}
                  placeholder="Button label"
                  onChange={(e) => onChange(patchHeader(draft, { buttonLabel: e.target.value.replace(/[<>]/g, '') }))}
                  className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                />
                <input
                  type="text"
                  maxLength={240}
                  value={header.buttonUrl ?? draft.ctaUrl ?? ''}
                  placeholder="#contact or https://..."
                  onChange={(e) => onChange(patchHeader(draft, { buttonUrl: e.target.value.replace(/[<>]/g, '') }))}
                  className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {focus !== 'header' && (
        <div className="space-y-2.5">
          {!footerPart && (
          <div>
            <span className={labelClass}>Footer</span>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {STARTER_FOOTER_LAYOUTS.map((l) => (
                <button key={l} type="button" className={chip(footer.layout === l)} onClick={() => onChange(patchFooter(draft, { layout: l }))}>
                  {FOOTER_LAYOUT_LABELS[l]}
                </button>
              ))}
            </div>
          </div>
          )}
          {footer.layout !== 'simple' && (
            <div className="space-y-2.5">
              {(!footerPart || footerPart === 'brand') && (
              <div ref={brandRef} className={`space-y-2 rounded-lg p-1 -m-1 ${footerPart === 'brand' ? 'ring-1 ring-[#D8EC36]' : ''}`}>
                <label className="block">
                  <span className={labelClass}>Brand / Site Name</span>
                  <input
                    type="text"
                    maxLength={80}
                    value={draft.siteTitle}
                    onChange={(e) => onChange({ ...draft, siteTitle: e.target.value.replace(/[<>]/g, '') })}
                    className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                  />
                </label>
                <label className="block">
                  <span className={labelClass}>About line (leave empty to use the tagline)</span>
                  <input
                    type="text"
                    maxLength={200}
                    value={footer.about}
                    onChange={(e) => onChange(patchFooter(draft, { about: e.target.value.replace(/[<>]/g, '') }))}
                    className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                  />
                </label>
              </div>
              )}
              {!footerPart && (
              <div className="grid gap-1.5">
                <Check label="Quick links" checked={footer.links} onChange={(on) => onChange(patchFooter(draft, { links: on }))} />
                <Check label="Contact details" checked={footer.contact} onChange={(on) => onChange(patchFooter(draft, { contact: on }))} />
                <Check label="Social links" checked={footer.social} onChange={(on) => onChange(patchFooter(draft, { social: on }))} />
              </div>
              )}

              {footer.links && (!footerPart || footerPart === 'explore') && (
                <div ref={exploreRef} className={`space-y-2 rounded-lg p-1 -m-1 ${footerPart === 'explore' ? 'ring-1 ring-[#D8EC36]' : ''}`}>
                  <label className="block">
                    <span className={labelClass}>Links Column Heading</span>
                    <input
                      type="text"
                      maxLength={40}
                      value={footer.exploreTitle ?? 'Explore'}
                      onChange={(e) => onChange(patchFooter(draft, { exploreTitle: e.target.value.replace(/[<>]/g, '') }))}
                      className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                    />
                  </label>
                  <LinkListEditor
                    title="Explore Links"
                    links={footer.customLinks ?? resolved?.footer.links ?? []}
                    isCustom={Boolean(footer.customLinks)}
                    onChange={(customLinks) => onChange(patchFooter(draft, { customLinks }))}
                    onReset={() => onChange(patchFooter(draft, { customLinks: undefined }))}
                  />
                </div>
              )}

              {footer.contact && (!footerPart || footerPart === 'contact') && (
                <div ref={contactRef} className={`space-y-1.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/40 ${footerPart === 'contact' ? 'ring-1 ring-[#D8EC36]' : ''}`}>
                  <div className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Footer Contact Details</div>
                  <div className="grid gap-1.5">
                    <input
                      type="text"
                      maxLength={40}
                      value={footer.contactTitle ?? 'Contact'}
                      placeholder="Contact column heading"
                      onChange={(e) => onChange(patchFooter(draft, { contactTitle: e.target.value.replace(/[<>]/g, '') }))}
                      className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                    />
                    <input
                      type="email"
                      value={draft.contactEmail ?? ''}
                      placeholder="Email (e.g. hello@yourdomain.com)"
                      onChange={(e) => onChange({ ...draft, contactEmail: e.target.value || null })}
                      className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                    />
                    <input
                      type="text"
                      maxLength={40}
                      value={intakeContact.phone}
                      placeholder="Phone (e.g. +1 555 123 4567)"
                      onChange={(e) => patchIntakeContact({ phone: e.target.value.replace(/[<>]/g, '') })}
                      className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                    />
                    <input
                      type="text"
                      maxLength={140}
                      value={intakeContact.address}
                      placeholder="Address (e.g. 123 Main St, London)"
                      onChange={(e) => patchIntakeContact({ address: e.target.value.replace(/[<>]/g, '') })}
                      className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                    />
                    <input
                      type="text"
                      maxLength={100}
                      value={intakeContact.hours}
                      placeholder="Hours (e.g. Mon–Fri 9am–5pm)"
                      onChange={(e) => patchIntakeContact({ hours: e.target.value.replace(/[<>]/g, '') })}
                      className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                    />
                  </div>
                </div>
              )}

              {footer.social && (!footerPart || footerPart === 'follow') && (
                <div ref={followRef} className={`space-y-1.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/40 ${footerPart === 'follow' ? 'ring-1 ring-[#D8EC36]' : ''}`}>
                  <div className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                    Social Links (leave blank to hide an icon)
                  </div>
                  <input
                    type="text"
                    maxLength={40}
                    value={footer.followTitle ?? 'Follow'}
                    placeholder="Social column heading"
                    onChange={(e) => onChange(patchFooter(draft, { followTitle: e.target.value.replace(/[<>]/g, '') }))}
                    className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                  />
                  {SOCIAL_PLATFORMS.map(([plat, label, ph]) => {
                    const curLine = socialLines.find((l) => l.toLowerCase().startsWith(`${plat}|`));
                    const curVal = curLine ? curLine.slice(plat.length + 1) : '';
                    return (
                      <div key={plat} className="flex items-center gap-2">
                        <span className="w-20 shrink-0 text-[11px] font-medium text-neutral-700 dark:text-neutral-300">{label}</span>
                        <input
                          value={curVal}
                          placeholder={ph}
                          onChange={(e) => updateSocialLink(plat, e.target.value)}
                          className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          {(!footerPart || footerPart === 'copyright') && (
          <label ref={copyrightRef} className={`block rounded-lg p-1 -m-1 ${footerPart === 'copyright' ? 'ring-1 ring-[#D8EC36]' : ''}`}>
            <span className={labelClass}>Copyright / Bottom Line (leave empty for default)</span>
            <input
              type="text"
              maxLength={160}
              value={footer.copyright ?? ''}
              placeholder="© 2026 Your Business · All rights reserved"
              onChange={(e) => onChange(patchFooter(draft, { copyright: e.target.value.replace(/[<>]/g, '') || undefined }))}
              className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
            />
          </label>
          )}
        </div>
      )}
    </div>
  );
}

/** The look of the top of the page. "Original" is the plain hero older pages have. */
export function HeroStyleControls({
  draft,
  onChange,
  pickImage,
  onError,
}: {
  draft: StarterPageContent;
  onChange: (next: StarterPageContent) => void;
  pickImage: (file: File) => Promise<string>;
  onError: (message: string) => void;
}) {
  const current = draft.layout?.hero ?? null;
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-2 border-t border-neutral-200 pt-3 dark:border-neutral-800" data-testid="hero-style-controls">
      <span className="flex items-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
        <LayoutTemplate className="h-3.5 w-3.5" /> Top of the page
      </span>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={chip(current === null)} onClick={() => onChange(removeLayout(draft))}>
          Original
        </button>
        {STARTER_HERO_VARIANTS.map((v) => (
          <button key={v} type="button" className={chip(current === v)} onClick={() => onChange(setHero(draft, v))}>
            {STARTER_HERO_LABELS[v]}
          </button>
        ))}
      </div>
      {(current === 'image' || current === 'split') && (
        <div className="space-y-1.5">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              setBusy(true);
              try {
                onChange({ ...draft, mediaDataUrl: await pickImage(file) });
              } catch (err) {
                onError(err instanceof Error ? err.message : 'Unable to use that image');
              } finally {
                setBusy(false);
              }
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-800 hover:border-neutral-500 disabled:opacity-60 dark:border-neutral-700 dark:text-neutral-200"
            >
              {busy ? 'Adding...' : draft.mediaDataUrl ? 'Replace the picture' : 'Add a picture'}
            </button>
            {draft.mediaDataUrl && (
              <button type="button" onClick={() => onChange({ ...draft, mediaDataUrl: null })} className="text-xs font-medium text-neutral-600 hover:underline dark:text-neutral-400">
                Remove
              </button>
            )}
          </div>
          {draft.mediaDataUrl && (
            <label className="flex flex-col gap-1 text-[11px] text-neutral-500 dark:text-neutral-400">
              What the picture shows (for people who cannot see it)
              <input
                type="text"
                maxLength={140}
                value={draft.mediaAlt ?? ''}
                onChange={(e) => onChange({ ...draft, mediaAlt: e.target.value.replace(/[<>]/g, '') })}
                className="rounded-lg border border-neutral-300 bg-transparent px-2 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:text-neutral-100"
              />
            </label>
          )}
          {!draft.mediaDataUrl && <p className="m-0 text-[11px] text-neutral-500 dark:text-neutral-400">Without a picture, a colour panel is used.</p>}
        </div>
      )}
    </div>
  );
}
