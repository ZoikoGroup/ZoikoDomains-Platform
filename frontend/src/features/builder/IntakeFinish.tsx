'use client';

import React from 'react';
import { STARTER_INTAKE_PAGES, STARTER_INTAKE_TONES, type StarterIntakePage } from '@zoiko/shared';
import { decideFinish, setContactForm, setTone, togglePage, type IntakeFormState } from './intake';

const PAGE_LABEL: Record<StarterIntakePage, string> = {
  about: 'About', services: 'Services', contact: 'Contact', gallery: 'Gallery', blog: 'Blog',
};
const TONE_LABEL: Record<(typeof STARTER_INTAKE_TONES)[number], string> = {
  friendly: 'Friendly', professional: 'Professional', playful: 'Playful', luxury: 'Luxury', bold: 'Bold', calm: 'Calm',
};

const chip = (on: boolean) =>
  `rounded-full border px-3 py-1 text-xs font-medium transition ${
    on
      ? 'border-[#D8EC36] bg-[#D8EC36]/40 text-[#2f3a00] dark:text-[#D8EC36]'
      : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800'
  }`;

/**
 * The last step, shown above the describe-and-build box: which extra pages to start with, the contact form, and the voice
 * of the writing. Every choice is optional; whatever is left alone is chosen by the builder.
 */
export function IntakeFinish({ form, onChange }: { form: IntakeFormState; onChange: (next: IntakeFormState) => void }) {
  const f = form.finish;
  return (
    <div className="mt-5 space-y-4 rounded-3xl bg-white p-5 text-left shadow-xl shadow-black/5 ring-1 ring-neutral-200/70 dark:bg-[#161616] dark:ring-neutral-800" data-testid="intake-finish">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Pages and finish</h3>
        <button type="button" className={chip(false)} onClick={() => onChange(decideFinish(form))}>Decide for me</button>
      </div>

      <div>
        <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Extra pages <span className="font-normal text-neutral-500">(optional, Home is always included)</span></p>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Extra pages">
          {STARTER_INTAKE_PAGES.map((p) => (
            <button key={p} type="button" aria-pressed={f.pages.includes(p)} className={chip(f.pages.includes(p))} onClick={() => onChange(togglePage(form, p))}>
              {PAGE_LABEL[p]}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Contact form<span className="font-normal text-neutral-500 dark:text-neutral-400"> (optional)</span></p>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Contact form">
          <button type="button" aria-pressed={f.contactForm === 'on'} className={chip(f.contactForm === 'on')} onClick={() => onChange(setContactForm(form, 'on'))}>Show a form</button>
          <button type="button" aria-pressed={f.contactForm === 'off'} className={chip(f.contactForm === 'off')} onClick={() => onChange(setContactForm(form, 'off'))}>No form</button>
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Tone of voice<span className="font-normal text-neutral-500 dark:text-neutral-400"> (optional)</span></p>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Tone of voice">
          {STARTER_INTAKE_TONES.map((t) => (
            <button key={t} type="button" aria-pressed={f.tone === t} className={chip(f.tone === t)} onClick={() => onChange(setTone(form, t))}>
              {TONE_LABEL[t]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
