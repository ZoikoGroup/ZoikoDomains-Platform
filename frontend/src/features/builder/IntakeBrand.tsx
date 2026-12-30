'use client';

import React, { useRef, useState } from 'react';
import {
  STARTER_DESIGN_FONTS,
  STARTER_DESIGN_PRESETS,
  STARTER_DESIGN_RADII,
  starterFontStack,
  type StarterDesignPreset,
} from '@zoiko/shared';
import { ColorPopover } from './ColorPopover';
import { allFontFacesCss } from './design';
import {
  INTAKE_STEP_TOTAL,
  setBrandingValue,
  toggleBrandingDecided,
  type BrandingKey,
  type IntakeFormState,
} from './intake';

const RADIUS_PX = { sharp: 3, soft: 12, round: 24 } as const;
const RADIUS_LABEL = { sharp: 'Sharp', soft: 'Soft', round: 'Round' } as const;
const COLOUR_FIELDS: Array<{ key: 'primary' | 'secondary' | 'highlight'; label: string; hint: string }> = [
  { key: 'primary', label: 'Main colour', hint: 'Buttons and links' },
  { key: 'secondary', label: 'Second colour', hint: 'Badges and decoration' },
  { key: 'highlight', label: 'Accent', hint: 'A small bright touch' },
];

const chip = (on: boolean) =>
  `rounded-full border px-3 py-1 text-xs font-medium transition ${
    on
      ? 'border-[#D8EC36] bg-[#D8EC36]/40 text-[#2f3a00] dark:text-[#D8EC36]'
      : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800'
  }`;
const inputClass =
  'w-full rounded-xl border border-transparent bg-neutral-50 px-3.5 py-2.5 text-sm ring-1 ring-neutral-200/80 text-neutral-900 placeholder:text-neutral-400 focus:border-[#D8EC36] focus:outline-none focus:ring-2 focus:ring-[#D8EC36]/40 disabled:bg-neutral-50 disabled:text-neutral-500 dark:border-neutral-700 dark:bg-[#161616] dark:text-neutral-100 dark:disabled:bg-neutral-900';

const HEX6 = /^#[0-9a-fA-F]{6}$/;

/** What the choices add up to so far: the chosen preset, with every colour, corner and mode picked by hand laid over it. */
function effectiveLook(form: IntakeFormState) {
  const val = (k: BrandingKey) => (form.branding[k].decided ? '' : form.branding[k].value);
  const preset: StarterDesignPreset | undefined = STARTER_DESIGN_PRESETS.find((p) => p.id === val('presetId'));
  const base = preset?.design;
  const colour = (k: 'primary' | 'secondary' | 'highlight') => (HEX6.test(val(k)) ? val(k) : base?.palette[k]);
  const scheme = val('scheme') === 'dark' || val('scheme') === 'light' ? (val('scheme') as 'light' | 'dark') : base?.scheme;
  const radius = (STARTER_DESIGN_RADII as readonly string[]).includes(val('radius')) ? (val('radius') as keyof typeof RADIUS_PX) : base?.radius;
  const primary = colour('primary');
  const secondary = colour('secondary');
  const highlight = colour('highlight');
  const anything = Boolean(preset || primary || secondary || highlight || scheme || radius);
  return { preset, primary, secondary, highlight, scheme, radius, anything };
}

/**
 * Step 3: the look and brand. A fast path (pick a ready-made look) and optional detail below it (colours, light or dark,
 * corners, fonts, logo). Everything is optional: whatever is left empty is chosen by the builder.
 */
export function IntakeBrand({
  categoryLabel,
  domainLabel,
  form,
  onChange,
  onContinue,
  onDecideAll,
  pickLogo,
  onError,
}: {
  categoryLabel: string;
  domainLabel: string;
  form: IntakeFormState;
  onChange: (next: IntakeFormState) => void;
  onContinue: () => void;
  /** "Decide everything for me" on this step. */
  onDecideAll: () => void;
  /** Turns a chosen file into a small logo image, or throws a plain message. */
  pickLogo: (file: File) => Promise<string>;
  onError: (message: string) => void;
}) {
  const look = effectiveLook(form);
  const [openColour, setOpenColour] = useState<BrandingKey | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const iconRef = useRef<HTMLInputElement>(null);
  const b = form.branding;
  const val = (k: BrandingKey) => (b[k].decided ? '' : b[k].value);
  const set = (k: BrandingKey, v: string) => onChange(setBrandingValue(form, k, v));
  const decideLabel = (k: BrandingKey) => (b[k].decided ? 'We will decide' : 'Decide for me');
  const decideButton = (k: BrandingKey) => (
    <button
      type="button"
      onClick={() => onChange(toggleBrandingDecided(form, k))}
      aria-pressed={b[k].decided}
      className={chip(b[k].decided)}
    >
      {decideLabel(k)}
    </button>
  );
  const headingFonts = STARTER_DESIGN_FONTS.filter((f) => f.suits.includes('heading'));
  const bodyFonts = STARTER_DESIGN_FONTS.filter((f) => f.suits.includes('body'));

  const previewBg = look.scheme === 'dark' ? '#0f172a' : '#ffffff';
  const previewSurface = look.scheme === 'dark' ? '#1e293b' : '#f5f5f4';
  const previewFg = look.scheme === 'dark' ? '#f8fafc' : '#171717';
  const previewRadius = RADIUS_PX[look.radius ?? 'soft'];

  return (
    <div className="mx-auto max-w-2xl text-center">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3.5 py-1.5 text-xs font-semibold text-neutral-700 shadow-sm backdrop-blur dark:bg-neutral-900/80 dark:text-neutral-200">
        Step 3 of {INTAKE_STEP_TOTAL} · {categoryLabel}
      </span>
      <h2 className="mt-3 text-2xl font-bold tracking-tight text-neutral-900 dark:text-white sm:text-4xl">Your look and brand</h2>
      <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
        Pick a look for {domainLabel}, or set your own colours and logo. Anything you skip, we will choose to suit your business, and you can change it afterwards.
      </p>

      <form
        className="mt-6 space-y-6 rounded-3xl bg-white p-6 text-left shadow-xl shadow-black/5 ring-1 ring-neutral-200/70 dark:bg-[#161616] dark:ring-neutral-800"
        onSubmit={(e) => {
          e.preventDefault();
          onContinue();
        }}
      >
        <style>{allFontFacesCss()}</style>
        <section aria-labelledby="brand-looks">
          <div className="flex items-center justify-between gap-3">
            <h3 id="brand-looks" className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Pick a look</h3>
            {decideButton('presetId')}
          </div>
          {b.presetId.decided ? (
            <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">We will choose a look that suits your business.</p>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4" role="radiogroup" aria-label="Ready-made looks">
              {STARTER_DESIGN_PRESETS.map((p) => {
                const on = val('presetId') === p.id;
                const pal = p.design.palette;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => set('presetId', on ? '' : p.id)}
                    className={`overflow-hidden rounded-xl border text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D8EC36]/70 ${
                      on ? 'border-[#D8EC36] ring-2 ring-[#D8EC36]/60' : 'border-neutral-200 hover:border-neutral-400 dark:border-neutral-700'
                    }`}
                  >
                    <span className="flex h-12 items-end gap-1 p-1.5" style={{ background: pal.background }}>
                      <span className="h-3.5 w-6 rounded-sm" style={{ background: pal.primary }} />
                      <span className="h-3.5 w-3 rounded-sm" style={{ background: pal.secondary }} />
                      <span className="h-3.5 w-2 rounded-sm" style={{ background: pal.highlight }} />
                      <span className="ml-auto h-6 w-8 rounded-sm" style={{ background: pal.surface }} />
                    </span>
                    <span className="block truncate bg-white px-2 py-1.5 text-[11px] font-medium text-neutral-800 dark:bg-[#1c1c1c] dark:text-neutral-100">{p.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <details className="rounded-2xl bg-neutral-50 p-3.5 dark:bg-neutral-900" open={Boolean(look.anything && !val('presetId'))}>
          <summary className="cursor-pointer text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            Customise colours, corners, fonts and logo (optional)
          </summary>

          <div className="mt-4 space-y-5">
            <div>
              <h4 className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">Colours</h4>
              <div className="mt-2 grid gap-3 sm:grid-cols-3">
                {COLOUR_FIELDS.map((c) => {
                  const decided = b[c.key].decided;
                  const shown = decided ? '' : b[c.key].value;
                  const swatch = HEX6.test(shown) ? shown : look[c.key] ?? '#d4d4d4';
                  return (
                    <div key={c.key} className="relative">
                      <label htmlFor={`brand-${c.key}`} className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                        {c.label}
                      </label>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{c.hint}</p>
                      <div className="mt-1 flex items-center gap-2">
                        <button
                          type="button"
                          disabled={decided}
                          onClick={() => setOpenColour(openColour === c.key ? null : c.key)}
                          aria-label={`Choose ${c.label.toLowerCase()}`}
                          className="size-9 shrink-0 rounded-lg border border-neutral-300 disabled:opacity-50 dark:border-neutral-600"
                          style={{ background: swatch }}
                        />
                        <input
                          id={`brand-${c.key}`}
                          value={shown}
                          disabled={decided}
                          onChange={(e) => set(c.key, e.target.value)}
                          placeholder={decided ? 'We will choose' : '#0a7c78'}
                          maxLength={7}
                          spellCheck={false}
                          autoComplete="off"
                          className={inputClass}
                        />
                      </div>
                      <div className="mt-1.5">{decideButton(c.key)}</div>
                      {openColour === c.key && !decided ? (
                        <ColorPopover
                          value={HEX6.test(shown) ? shown : look[c.key]}
                          onChange={(hex) => set(c.key, hex)}
                          onReset={() => {
                            set(c.key, '');
                            setOpenColour(null);
                          }}
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">Light or dark</h4>
                  {decideButton('scheme')}
                </div>
                {!b.scheme.decided ? (
                  <div className="mt-2 flex gap-2">
                    {(['light', 'dark'] as const).map((s) => (
                      <button key={s} type="button" onClick={() => set('scheme', val('scheme') === s ? '' : s)} className={chip(val('scheme') === s)}>
                        {s === 'light' ? 'Light' : 'Dark'}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">Corners</h4>
                  {decideButton('radius')}
                </div>
                {!b.radius.decided ? (
                  <div className="mt-2 flex gap-2">
                    {STARTER_DESIGN_RADII.map((r) => (
                      <button key={r} type="button" onClick={() => set('radius', val('radius') === r ? '' : r)} className={chip(val('radius') === r)}>
                        {RADIUS_LABEL[r]}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              {([['headingFont', 'Heading font', headingFonts], ['bodyFont', 'Text font', bodyFonts]] as const).map(([k, label, fonts]) => (
                <div key={k}>
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor={`brand-${k}`} className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">{label}</label>
                    {decideButton(k)}
                  </div>
                  <select
                    id={`brand-${k}`}
                    value={val(k)}
                    disabled={b[k].decided}
                    onChange={(e) => set(k, e.target.value)}
                    className={`mt-2 ${inputClass}`}
                    style={val(k) ? { fontFamily: starterFontStack(val(k) as never) } : undefined}
                  >
                    <option value="">{b[k].decided ? 'We will choose' : 'Choose a font'}</option>
                    {fonts.map((f) => (
                      <option key={f.id} value={f.id} style={{ fontFamily: starterFontStack(f.id), fontSize: 17 }}>{f.family}</option>
                    ))}
                  </select>
                  <p className="m-0 mt-1.5 truncate text-sm text-neutral-600 dark:text-neutral-300" style={val(k) ? { fontFamily: starterFontStack(val(k) as never) } : undefined} data-testid={`font-sample-${k}`}>
                    {val(k) ? 'The quick brown fox jumps over the lazy dog' : ' '}
                  </p>
                </div>
              ))}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">Logo</h4>
              </div>
              {/* No "Decide for me" here: we never make up a logo, so leaving it empty simply means no logo. */}
              <div className="mt-2 flex flex-wrap items-center gap-3">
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
                        set('logoDataUrl', await pickLogo(file));
                      } catch (err) {
                        onError(err instanceof Error ? err.message : 'Unable to use that image');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  />
                  {val('logoDataUrl') ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={val('logoDataUrl')} alt="Your logo" className="h-12 max-w-[160px] rounded-lg border border-neutral-200 bg-white object-contain p-1 dark:border-neutral-700" />
                  ) : null}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => fileRef.current?.click()}
                    className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-800 hover:border-neutral-500 disabled:opacity-60 dark:border-neutral-700 dark:text-neutral-200"
                  >
                    {busy ? 'Reading…' : val('logoDataUrl') ? 'Change logo' : 'Upload logo'}
                  </button>
                  {val('logoDataUrl') ? (
                    <button type="button" onClick={() => set('logoDataUrl', '')} className="text-xs font-medium text-neutral-500 hover:underline dark:text-neutral-400">
                      Remove
                    </button>
                  ) : (
                    <span className="text-[11px] text-neutral-500 dark:text-neutral-400">PNG, JPEG or WebP. It goes in your header and footer.</span>
                  )}
                </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">Browser tab icon (favicon)</h4>
              {/* Optional, and never made up: leaving it empty simply means the browser's default icon. */}
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <input
                  ref={iconRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  aria-label="Upload favicon"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    setBusy(true);
                    try {
                      set('faviconDataUrl', await pickLogo(file));
                    } catch (err) {
                      onError(err instanceof Error ? err.message : 'Unable to use that image');
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
                {val('faviconDataUrl') ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={val('faviconDataUrl')} alt="Your favicon" className="size-8 rounded border border-neutral-200 bg-white object-contain p-0.5 dark:border-neutral-700" />
                ) : null}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => iconRef.current?.click()}
                  className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-800 hover:border-neutral-500 disabled:opacity-60 dark:border-neutral-700 dark:text-neutral-200"
                >
                  {busy ? 'Reading…' : val('faviconDataUrl') ? 'Change icon' : 'Upload icon'}
                </button>
                {val('faviconDataUrl') ? (
                  <button type="button" onClick={() => set('faviconDataUrl', '')} className="text-xs font-medium text-neutral-500 hover:underline dark:text-neutral-400">
                    Remove
                  </button>
                ) : (
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400">A small square picture works best. Skip it to use the default.</span>
                )}
              </div>
            </div>
          </div>
        </details>

        <div aria-live="polite">
          <h3 className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">Preview</h3>
          {look.anything ? (
            <div
              className="mt-2 flex flex-wrap items-center gap-3 p-4"
              style={{ background: previewBg, color: previewFg, borderRadius: previewRadius + 4, border: '1px solid rgba(0,0,0,.08)' }}
              data-testid="brand-preview"
            >
              {val('logoDataUrl') ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={val('logoDataUrl')} alt="" className="h-8 max-w-[96px] object-contain" />
              ) : null}
              <div className="min-w-[140px] flex-1">
                <p className="m-0 text-sm font-bold">Your headline here</p>
                <p className="m-0 mt-0.5 text-xs opacity-70">A short line about your {categoryLabel.toLowerCase()} website.</p>
              </div>
              <span className="px-3.5 py-1.5 text-xs font-semibold" style={{ background: look.primary ?? '#0a7c78', color: '#fff', borderRadius: previewRadius }}>Button</span>
              <div className="flex gap-1.5" aria-hidden="true">
                <span className="size-4 rounded-full" style={{ background: look.secondary ?? '#14b8a6' }} />
                <span className="size-4 rounded-full" style={{ background: look.highlight ?? '#f59e0b' }} />
              </div>
              <div className="h-8 w-full" style={{ background: previewSurface, borderRadius: previewRadius }} aria-hidden="true" />
            </div>
          ) : (
            <p className="mt-2 rounded-xl bg-neutral-50 px-3.5 py-3 text-xs text-neutral-500 dark:bg-neutral-900 dark:text-neutral-400">
              Nothing chosen yet. We will pick colours, fonts and a style that suit your business.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={onDecideAll}
            className="rounded-full bg-neutral-100 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700"
          >
            Decide everything for me
          </button>
          <button
            type="submit"
            className="rounded-full bg-[#D8EC36] px-6 py-2 text-sm font-semibold text-[#171717] shadow-sm hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D8EC36]/60"
          >
            Continue
          </button>
        </div>
      </form>
    </div>
  );
}
