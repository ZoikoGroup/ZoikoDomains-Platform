'use client';

import React, { useRef, useState } from 'react';
import { STARTER_SOCIAL_INFO, STARTER_SOCIAL_PLATFORMS } from '@zoiko/shared';
import {
  addGalleryImage,
  addService,
  addTestimonial,
  CONTENT_LIMITS,
  INTAKE_STEP_TOTAL,
  removeGalleryImage,
  removeService,
  removeTestimonial,
  setContentText,
  setService,
  setSocialLink,
  setTestimonial,
  type IntakeFormState,
} from './intake';

/** The platforms shown from the start. Every other one is added from the menu, and none is required. */
const COMMON_PLATFORMS: Array<(typeof STARTER_SOCIAL_PLATFORMS)[number]> = ['instagram', 'facebook', 'linkedin', 'x', 'tiktok', 'youtube', 'whatsapp', 'email'];

const inputClass =
  'w-full rounded-xl border border-transparent bg-neutral-50 px-3.5 py-2.5 text-sm ring-1 ring-neutral-200/80 text-neutral-900 placeholder:text-neutral-400 focus:border-[#D8EC36] focus:outline-none focus:ring-2 focus:ring-[#D8EC36]/40 dark:border-neutral-700 dark:bg-[#161616] dark:text-neutral-100';
const smallButton =
  'rounded-full border border-neutral-200 px-3 py-1 text-xs font-medium text-neutral-600 hover:bg-neutral-50 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800';
const linkButton = 'text-xs font-medium text-neutral-500 hover:underline dark:text-neutral-400';

/**
 * Step 4: content and links. Everything is optional: whatever is left empty, the builder writes or leaves out.
 * Testimonials are only ever the customer's own, so nothing here is invented on the page.
 */
export function IntakeContent({
  categoryLabel,
  isStore,
  form,
  onChange,
  onContinue,
  onDecideAll,
  pickImage,
  onError,
}: {
  categoryLabel: string;
  isStore: boolean;
  form: IntakeFormState;
  onChange: (next: IntakeFormState) => void;
  onContinue: () => void;
  /** "Decide everything for me" on this step. */
  onDecideAll: () => void;
  /** Turns a chosen file into a small image, or throws a plain message. */
  pickImage: (file: File) => Promise<string>;
  onError: (message: string) => void;
}) {
  const c = form.content;
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const noun = isStore ? 'product' : 'service';
  const [added, setAdded] = useState<Array<(typeof STARTER_SOCIAL_PLATFORMS)[number]>>([]);
  const shown = STARTER_SOCIAL_PLATFORMS.filter((p) => COMMON_PLATFORMS.includes(p) || added.includes(p) || c.links[p] !== '');
  const more = STARTER_SOCIAL_PLATFORMS.filter((p) => !shown.includes(p));

  return (
    <div className="mx-auto max-w-2xl text-center">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3.5 py-1.5 text-xs font-semibold text-neutral-700 shadow-sm backdrop-blur dark:bg-neutral-900/80 dark:text-neutral-200">
        Step 4 of {INTAKE_STEP_TOTAL} · {categoryLabel}
      </span>
      <h2 className="mt-3 text-2xl font-bold tracking-tight text-neutral-900 dark:text-white sm:text-4xl">Content and links</h2>
      <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
        Add what you already have. Anything you skip, we will write for you, and you can change all of it afterwards.
      </p>

      <form
        className="mt-6 space-y-6 rounded-3xl bg-white p-6 text-left shadow-xl shadow-black/5 ring-1 ring-neutral-200/70 dark:bg-[#161616] dark:ring-neutral-800"
        onSubmit={(e) => {
          e.preventDefault();
          onContinue();
        }}
      >
        <section aria-labelledby="content-words" className="grid gap-3 sm:grid-cols-2">
          <h3 id="content-words" className="sr-only">Your words</h3>
          <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
            Tagline<span className="font-normal text-neutral-500 dark:text-neutral-400"> (optional)</span>
            <input className={`${inputClass} mt-1`} value={c.tagline} maxLength={CONTENT_LIMITS.tagline} placeholder="We will write one" onChange={(e) => onChange(setContentText(form, 'tagline', e.target.value))} />
          </label>
          <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
            Main button wording<span className="font-normal text-neutral-500 dark:text-neutral-400"> (optional)</span>
            <input className={`${inputClass} mt-1`} value={c.ctaLabel} maxLength={CONTENT_LIMITS.ctaLabel} placeholder="Get in touch" onChange={(e) => onChange(setContentText(form, 'ctaLabel', e.target.value))} />
          </label>
        </section>

        <section aria-labelledby="content-services">
          <div className="flex items-center justify-between gap-3">
            <h3 id="content-services" className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{isStore ? 'Products' : 'Services'}<span className="font-normal text-neutral-500 dark:text-neutral-400"> (optional)</span></h3>
            <button type="button" className={smallButton} disabled={c.services.length >= CONTENT_LIMITS.services} onClick={() => onChange(addService(form))}>
              Add a {noun}
            </button>
          </div>
          {c.services.length === 0 ? (
            <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">None added. We will suggest {noun}s that suit your business.</p>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {c.services.map((s, i) => (
                <li key={i} className="grid gap-2 rounded-xl bg-neutral-50 p-3 dark:bg-neutral-900 sm:grid-cols-[1fr_2fr_auto]">
                  <input aria-label={`Name of ${noun} ${i + 1}`} className={inputClass} value={s.title} maxLength={CONTENT_LIMITS.serviceTitle} placeholder="Name" onChange={(e) => onChange(setService(form, i, 'title', e.target.value))} />
                  <input aria-label={`Short description of ${noun} ${i + 1}`} className={inputClass} value={s.body} maxLength={CONTENT_LIMITS.serviceBody} placeholder="One short sentence (optional)" onChange={(e) => onChange(setService(form, i, 'body', e.target.value))} />
                  <button type="button" className={linkButton} onClick={() => onChange(removeService(form, i))}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="content-links">
          <h3 id="content-links" className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Social links<span className="font-normal text-neutral-500 dark:text-neutral-400"> (optional)</span></h3>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {shown.map((p) => (
              <label key={p} className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                <span className="flex items-center justify-between">
                  {STARTER_SOCIAL_INFO[p].label}
                  {COMMON_PLATFORMS.includes(p) ? null : (
                    <button
                      type="button"
                      className={linkButton}
                      onClick={() => {
                        onChange(setSocialLink(form, p, ''));
                        setAdded((a) => a.filter((x) => x !== p));
                      }}
                    >
                      Remove
                    </button>
                  )}
                </span>
                <input className={`${inputClass} mt-1`} value={c.links[p]} maxLength={CONTENT_LIMITS.link} placeholder={STARTER_SOCIAL_INFO[p].placeholder} onChange={(e) => onChange(setSocialLink(form, p, e.target.value))} />
              </label>
            ))}
          </div>
          {more.length > 0 ? (
            <label className="mt-3 flex items-center gap-2 text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Add another platform
              <select
                className="rounded-lg border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-[#161616]"
                value=""
                onChange={(e) => {
                  const p = e.target.value as (typeof STARTER_SOCIAL_PLATFORMS)[number];
                  if (p) setAdded((a) => [...a, p]);
                }}
              >
                <option value="">Choose…</option>
                {more.map((p) => (
                  <option key={p} value={p}>{STARTER_SOCIAL_INFO[p].label}</option>
                ))}
              </select>
            </label>
          ) : null}
          <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">All optional. Only the ones you fill in appear in your footer.</p>
        </section>

        <section aria-labelledby="content-testimonials">
          <div className="flex items-center justify-between gap-3">
            <h3 id="content-testimonials" className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Customer words<span className="font-normal text-neutral-500 dark:text-neutral-400"> (optional)</span></h3>
            <button type="button" className={smallButton} disabled={c.testimonials.length >= CONTENT_LIMITS.testimonials} onClick={() => onChange(addTestimonial(form))}>
              Add one
            </button>
          </div>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">Only real words from real customers. If you add none, the page shows example reviews that you replace before publishing.</p>
          {c.testimonials.length > 0 ? (
            <ul className="mt-3 space-y-2.5">
              {c.testimonials.map((t, i) => (
                <li key={i} className="grid gap-2 rounded-xl bg-neutral-50 p-3 dark:bg-neutral-900 sm:grid-cols-[2fr_1fr_auto]">
                  <input aria-label={`What customer ${i + 1} said`} className={inputClass} value={t.quote} maxLength={CONTENT_LIMITS.quote} placeholder="What they said" onChange={(e) => onChange(setTestimonial(form, i, 'quote', e.target.value))} />
                  <input aria-label={`Name of customer ${i + 1}`} className={inputClass} value={t.name} maxLength={CONTENT_LIMITS.person} placeholder="Their name" onChange={(e) => onChange(setTestimonial(form, i, 'name', e.target.value))} />
                  <button type="button" className={linkButton} onClick={() => onChange(removeTestimonial(form, i))}>Remove</button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section aria-labelledby="content-photos">
          <div className="flex items-center justify-between gap-3">
            <h3 id="content-photos" className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Photos<span className="font-normal text-neutral-500 dark:text-neutral-400"> (optional)</span></h3>
            <button type="button" className={smallButton} disabled={busy || c.gallery.length >= CONTENT_LIMITS.gallery} onClick={() => fileRef.current?.click()}>
              {busy ? 'Reading…' : 'Add a photo'}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              aria-label="Add a photo"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                setBusy(true);
                try {
                  onChange(addGalleryImage(form, await pickImage(file)));
                } catch (err) {
                  onError(err instanceof Error ? err.message : 'Could not use that image.');
                } finally {
                  setBusy(false);
                }
              }}
            />
          </div>
          {c.gallery.length === 0 ? (
            <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">Up to {CONTENT_LIMITS.gallery}. Skip this and your page will have no gallery.</p>
          ) : (
            <ul className="mt-3 flex flex-wrap gap-2.5">
              {c.gallery.map((g, i) => (
                <li key={i} className="relative">
                  <img src={g} alt={`Photo ${i + 1}`} className="h-20 w-28 rounded-lg border border-neutral-200 object-cover dark:border-neutral-700" />
                  <button type="button" aria-label={`Remove photo ${i + 1}`} className="absolute right-1 top-1 rounded-full bg-black/60 px-1.5 text-xs text-white" onClick={() => onChange(removeGalleryImage(form, i))}>×</button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button type="button" onClick={onDecideAll} className="rounded-full bg-neutral-100 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700">
            Decide everything for me
          </button>
          <button type="submit" className="rounded-full bg-[#D8EC36] px-6 py-2 text-sm font-semibold text-[#171717] shadow-sm hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D8EC36]/60">
            Continue
          </button>
        </div>
      </form>
    </div>
  );
}
