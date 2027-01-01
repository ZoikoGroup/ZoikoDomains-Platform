'use client';

import React, { useEffect, useRef, useState } from 'react';
import { LayoutTemplate, PanelTop, Plus, Trash2 } from 'lucide-react';
import {
  STARTER_FOOTER_LAYOUTS,
  STARTER_ANCHORS,
  STARTER_HEADER_LAYOUTS,
  classifyStarterLink,
  starterChromeModel,
  starterHeadedSections,
  starterSectionAnchor,
  starterLinkPagePath,
  type StarterChromeLink,
  type StarterPageContent,
  type StarterSubPage,
  STARTER_SOCIAL_INFO,
  STARTER_SOCIAL_PLATFORMS,
  parseSocialLinks,
} from '@zoiko/shared';
import {
  removeLayout, setCards, setDensity, setHeadings, setHero, STARTER_CARD_LABELS, STARTER_CARD_STYLES, STARTER_DENSITIES, STARTER_DENSITY_LABELS,
  STARTER_HEADING_LABELS, STARTER_HEADING_STYLES, STARTER_HERO_LABELS, STARTER_HERO_VARIANTS,
} from './layout';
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

const SOCIAL_PLATFORMS = STARTER_SOCIAL_PLATFORMS.map((p) => [p, STARTER_SOCIAL_INFO[p].label, STARTER_SOCIAL_INFO[p].placeholder] as const);

const LINK_FIELD =
  'rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100';

const SECTION_CHOICES: Array<[string, string]> = [
  [`#${STARTER_ANCHORS.home}`, 'Top of the page'],
  [`#${STARTER_ANCHORS.about}`, 'About section'],
  [`#${STARTER_ANCHORS.main}`, 'Main blocks'],
  [`#${STARTER_ANCHORS.contact}`, 'Contact section'],
];

type LinkType = 'section' | 'page' | 'external';
const linkTypeOf = (href: string): LinkType => {
  const k = classifyStarterLink(href);
  return k === 'section' ? 'section' : k === 'page' ? 'page' : 'external';
};

/** One header or footer link: its words, and where it goes (a spot on this page, another page of the site, or a web address). */
function LinkRow({
  item,
  pages,
  sections,
  onChange,
  onRemove,
}: {
  item: StarterChromeLink;
  pages: StarterSubPage[];
  sections: Array<[string, string]>;
  onChange: (next: StarterChromeLink) => void;
  onRemove: () => void;
}) {
  const type = linkTypeOf(item.href);
  const path = starterLinkPagePath(item.href);
  const missing = type === 'page' && path !== null && path !== '/' && !pages.some((p) => p.path === path);
  const setType = (t: LinkType) => {
    if (t === type) return;
    onChange({ ...item, href: t === 'section' ? `#${STARTER_ANCHORS.contact}` : t === 'page' ? '/' : 'https://' });
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          maxLength={40}
          value={item.label}
          placeholder="Label"
          aria-label="Link label"
          onChange={(e) => onChange({ ...item, label: e.target.value.replace(/[<>]/g, '') })}
          className={`min-w-0 flex-1 ${LINK_FIELD}`}
        />
        <select
          aria-label="Where the link goes"
          value={type}
          onChange={(e) => setType(e.target.value as LinkType)}
          className={`w-[9.5rem] shrink-0 ${LINK_FIELD}`}
        >
          <option value="section">Spot on this page</option>
          <option value="page">Page of this site</option>
          <option value="external">Web address</option>
        </select>
        <button
          type="button"
          aria-label="Remove link"
          onClick={onRemove}
          className="rounded p-1 text-neutral-400 hover:bg-neutral-200/70 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
      {type === 'section' && (
        <select
          aria-label="Spot on this page"
          value={item.href}
          onChange={(e) => onChange({ ...item, href: e.target.value })}
          className={`w-full ${LINK_FIELD}`}
        >
          {![...SECTION_CHOICES, ...sections].some(([v]) => v === item.href) && <option value={item.href}>{item.href}</option>}
          {[...SECTION_CHOICES, ...sections].map(([v, name]) => (
            <option key={v} value={v}>
              {name}
            </option>
          ))}
        </select>
      )}
      {type === 'page' && (
        <select
          aria-label="Page of this site"
          value={item.href}
          onChange={(e) => onChange({ ...item, href: e.target.value })}
          className={`w-full ${LINK_FIELD} ${missing ? 'border-red-400 dark:border-red-500' : ''}`}
        >
          <option value="/">Home page</option>
          {pages.map((p) => (
            <option key={p.path} value={p.path}>
              {p.title} ({p.path})
            </option>
          ))}
          {missing && <option value={item.href}>{item.href} (page not found)</option>}
        </select>
      )}
      {type === 'external' && (
        <input
          type="text"
          maxLength={240}
          value={item.href}
          placeholder="https://example.com"
          aria-label="Web address"
          onChange={(e) => onChange({ ...item, href: e.target.value.replace(/[<>]/g, '') })}
          className={`w-full ${LINK_FIELD}`}
        />
      )}
      {missing && (
        <p className="m-0 text-[11px] text-red-600 dark:text-red-400">This page does not exist yet. Add it, or pick another page, before you publish.</p>
      )}
      {type === 'external' && item.href.trim() !== '' && item.href.trim() !== 'https://' && classifyStarterLink(item.href) === 'invalid' && (
        <p className="m-0 text-[11px] text-amber-700 dark:text-amber-400">Start the address with https:// or mailto: so the link works.</p>
      )}
    </div>
  );
}

function LinkListEditor({
  title,
  links,
  pages,
  sections,
  isCustom,
  onChange,
  onReset,
}: {
  title: string;
  links: StarterChromeLink[];
  pages: StarterSubPage[];
  sections: Array<[string, string]>;
  isCustom: boolean;
  onChange: (next: StarterChromeLink[]) => void;
  onReset: () => void;
}) {
  return (
    <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/40">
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
        <LinkRow
          key={idx}
          item={item}
          pages={pages}
          sections={sections}
          onChange={(next) => onChange(links.map((l, i) => (i === idx ? next : l)))}
          onRemove={() => onChange(links.filter((_, i) => i !== idx))}
        />
      ))}
    </div>
  );
}

/** The page's header and footer. Free manual edits, like the other controls. */
/** Site name as text, or an uploaded logo picture, for the header or the footer. */
function BrandPicker({
  where,
  value,
  onPatch,
  pickImage,
  onError,
}: {
  where: 'header' | 'footer';
  value: { brand?: 'text' | 'logo'; logo?: string; logoHeight?: number; logoAlt?: string };
  onPatch: (patch: { brand?: 'text' | 'logo'; logo?: string | undefined; logoHeight?: number; logoAlt?: string | undefined }) => void;
  pickImage?: (file: File) => Promise<string>;
  onError?: (message: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const logoOn = value.brand === 'logo';
  if (!pickImage) return null;
  return (
    <div className="mb-2 space-y-2 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/40">
      <span className={labelClass}>{where === 'header' ? 'Top left of the header' : 'Footer brand'}</span>
      <div className="flex gap-1.5">
        <button type="button" className={chip(!logoOn)} onClick={() => onPatch({ brand: 'text' })}>
          Site name
        </button>
        <button type="button" className={chip(logoOn)} onClick={() => onPatch({ brand: 'logo' })}>
          Logo
        </button>
      </div>
      {logoOn && (
        <div className="space-y-2">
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
                onPatch({ brand: 'logo', logo: await pickImage(file) });
              } catch (err) {
                onError?.(err instanceof Error ? err.message : 'Unable to use that image');
              } finally {
                setBusy(false);
              }
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            {value.logo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={value.logo} alt="Your logo" className="h-9 max-w-[120px] rounded border border-neutral-200 bg-white object-contain p-0.5" />
            )}
            <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className={chip(false)}>
              {busy ? 'Uploading...' : value.logo ? 'Replace logo' : 'Upload logo'}
            </button>
            {value.logo && (
              <button type="button" onClick={() => onPatch({ logo: undefined, brand: 'text' })} className="text-[11px] text-neutral-500 hover:underline">
                Remove
              </button>
            )}
          </div>
          {!value.logo && <p className="m-0 text-[11px] text-neutral-500">Upload a PNG, JPEG or WebP picture. Until then the site name shows.</p>}
          <label className="block">
            <span className={labelClass}>Logo height: {value.logoHeight ?? 40}px</span>
            <input
              type="range"
              min={16}
              max={120}
              value={value.logoHeight ?? 40}
              onChange={(e) => onPatch({ logoHeight: Number(e.target.value) })}
              className="w-full"
            />
          </label>
          <label className="block">
            <span className={labelClass}>Describe the logo (for screen readers)</span>
            <input
              type="text"
              maxLength={80}
              value={value.logoAlt ?? ''}
              placeholder="Your site name"
              onChange={(e) => onPatch({ logoAlt: e.target.value.replace(/[<>]/g, '') || undefined })}
              className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
            />
          </label>
        </div>
      )}
    </div>
  );
}

export function ChromeControls({
  draft,
  onChange,
  focus,
  footerPart,
  onBackToFooter,
  pickImage,
  onError,
}: {
  pickImage?: (file: File) => Promise<string>;
  onError?: (message: string) => void;
  draft: StarterPageContent;
  onChange: (next: StarterPageContent) => void;
  focus?: 'header' | 'footer';
  footerPart?: 'brand' | 'explore' | 'contact' | 'follow' | 'location' | 'copyright';
  onBackToFooter?: () => void;
}) {
  const brandRef = useRef<HTMLDivElement>(null);
  const exploreRef = useRef<HTMLDivElement>(null);
  const contactRef = useRef<HTMLDivElement>(null);
  const followRef = useRef<HTMLDivElement>(null);
  const locationRef = useRef<HTMLDivElement>(null);
  const copyrightRef = useRef<HTMLLabelElement>(null);

  useEffect(() => {
    const map = {
      brand: brandRef.current,
      explore: exploreRef.current,
      contact: contactRef.current,
      follow: followRef.current,
      location: locationRef.current,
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
  const headingChoices: Array<[string, string]> = starterHeadedSections(draft).map((h) => [`#${starterSectionAnchor(h.idx)}`, h.title]);
  const socialSection = draft.sections.find((s) => s.kind === 'social_links');
  const rawSocialBody = footer.socialLinksBody !== undefined ? footer.socialLinksBody : (socialSection?.body ?? '');
  const socialLines = rawSocialBody.split(/\r?\n/).filter(Boolean);
  const updateSocialLink = (plat: string, rawVal: string) => {
    const val = rawVal.trim().replace(/[<>]/g, '');
    const nextLines = socialLines.filter((l) => !l.toLowerCase().startsWith(`${plat}|`));
    if (val) nextLines.push(`${plat}|${val}`);
    const body = nextLines.join('\n').slice(0, 400);
    onChange(patchFooter(draft, { socialLinksBody: body, ...(val && !footer.social ? { social: true } : {}) }));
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
    location: 'Footer: Location',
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
            <BrandPicker where="header" value={header} onPatch={(p) => onChange(patchHeader(draft, p))} pickImage={pickImage} onError={onError} />
            <div className="grid gap-1.5">
              <Check label="Show a menu" checked={header.menu} onChange={(on) => onChange(patchHeader(draft, { menu: on }))} />
              <Check label="Show the main button" checked={header.button} onChange={(on) => onChange(patchHeader(draft, { button: on }))} />
              <Check label="Keep it at the top while scrolling" checked={header.sticky} onChange={(on) => onChange(patchHeader(draft, { sticky: on }))} />
            </div>
          </div>

          {header.menu && (
            <LinkListEditor
              pages={draft.pages ?? []}
              sections={headingChoices}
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
              {footerPart && footerPart !== 'copyright' && (
                <button
                  type="button"
                  onClick={() => {
                    onChange(
                      patchFooter(
                        draft,
                        footerPart === 'brand' ? { hideBrand: true } : footerPart === 'explore' ? { links: false } : footerPart === 'contact' ? { contact: false } : footerPart === 'location' ? { location: undefined } : { social: false },
                      ),
                    );
                    onBackToFooter?.();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900 dark:bg-transparent"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Discard this column
                </button>
              )}
              {(!footerPart || footerPart === 'brand') && (
              <div ref={brandRef} className={`space-y-2 rounded-lg p-1 -m-1 ${footerPart === 'brand' ? 'ring-1 ring-[#D8EC36]' : ''}`}>
                <BrandPicker where="footer" value={footer} onPatch={(p) => onChange(patchFooter(draft, p))} pickImage={pickImage} onError={onError} />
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
                <Check label="Brand, logo and About line" checked={!footer.hideBrand} onChange={(on) => onChange(patchFooter(draft, { hideBrand: on ? undefined : true }))} />
                <Check label="Quick links" checked={footer.links} onChange={(on) => onChange(patchFooter(draft, { links: on }))} />
                <Check label="Contact details" checked={footer.contact} onChange={(on) => onChange(patchFooter(draft, { contact: on }))} />
                <Check label="Location (opens in a map)" checked={Boolean(footer.location)} onChange={(on) => onChange(patchFooter(draft, { location: on || undefined }))} />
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
                    pages={draft.pages ?? []}
              sections={headingChoices}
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

              {footer.location && (!footerPart || footerPart === 'location') && (
                <div ref={locationRef} className={`space-y-1.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/40 ${footerPart === 'location' ? 'ring-1 ring-[#D8EC36]' : ''}`}>
                  <div className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Location</div>
                  <input
                    type="text"
                    maxLength={40}
                    value={footer.locationTitle ?? ''}
                    placeholder="Find us"
                    onChange={(e) => onChange(patchFooter(draft, { locationTitle: e.target.value.replace(/[<>]/g, '') || undefined }))}
                    className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs font-medium text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                  />
                  <input
                    type="text"
                    maxLength={200}
                    value={footer.locationAddress ?? ''}
                    placeholder="Address, e.g. 12 High Street, London"
                    onChange={(e) => onChange(patchFooter(draft, { locationAddress: e.target.value.replace(/[<>]/g, '') || undefined }))}
                    className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                  />
                  <input
                    type="url"
                    maxLength={300}
                    value={footer.mapUrl ?? ''}
                    placeholder="Map link (optional): paste a Google Maps share link"
                    onChange={(e) => onChange(patchFooter(draft, { mapUrl: e.target.value.trim() || undefined }))}
                    className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                  />
                  <p className="m-0 text-[11px] text-neutral-500">Clicking the address opens it in a map. Without a map link, a map search for the address is used.</p>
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
                      <div key={plat} className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="w-20 shrink-0 text-[11px] font-medium text-neutral-700 dark:text-neutral-300">{label}</span>
                          <input
                            value={curVal}
                            placeholder={ph}
                            onChange={(e) => updateSocialLink(plat, e.target.value)}
                            className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                          />
                        </div>
                        {curVal.trim() && parseSocialLinks(`${plat}|${curVal.trim()}`).length === 0 && (
                          <p className="ml-[88px] text-[11px] text-red-600">This does not look like a web address, so no icon is shown. Use a full address such as {ph}.</p>
                        )}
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
      <div className="space-y-1.5">
        <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Cards</span>
        <div className="flex flex-wrap gap-1.5">
          {STARTER_CARD_STYLES.map((v) => (
            <button key={v} type="button" className={chip((draft.layout?.cards ?? 'soft') === v)} onClick={() => onChange(setCards(draft, v))}>
              {STARTER_CARD_LABELS[v]}
            </button>
          ))}
        </div>
        <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Section headings</span>
        <div className="flex flex-wrap gap-1.5">
          {STARTER_HEADING_STYLES.map((v) => (
            <button key={v} type="button" className={chip((draft.layout?.headings ?? 'left') === v)} onClick={() => onChange(setHeadings(draft, v))}>
              {STARTER_HEADING_LABELS[v]}
            </button>
          ))}
        </div>
        <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Spacing</span>
        <div className="flex flex-wrap gap-1.5">
          {STARTER_DENSITIES.map((v) => (
            <button key={v} type="button" className={chip((draft.layout?.density ?? 'comfortable') === v)} onClick={() => onChange(setDensity(draft, v))}>
              {STARTER_DENSITY_LABELS[v]}
            </button>
          ))}
        </div>
      </div>
      {(current === 'image' || current === 'split' || current === 'split-left') && (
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
