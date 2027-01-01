'use client';

import React from 'react';
import { starterIntakeQuestions, type StarterPageCategory } from '@zoiko/shared';
import {
  INTAKE_ANSWER_MAX,
  INTAKE_STEP_TOTAL,
  setContactValue,
  setFieldValue,
  toggleDecided,
  type IntakeFormState,
} from './intake';

/**
 * Short guided questions shown before the first build. Every question can be skipped with
 * "Decide for me", and "Decide everything for me" skips the whole screen. Kept in its own file so
 * the large builder screen only needs one element to show it.
 */
export function IntakeQuestions({
  category,
  categoryLabel,
  domainLabel,
  form,
  onChange,
  onContinue,
  onDecideAll,
}: {
  category: StarterPageCategory;
  categoryLabel: string;
  domainLabel: string;
  form: IntakeFormState;
  onChange: (next: IntakeFormState) => void;
  onContinue: () => void;
  onDecideAll: () => void;
}) {
  const questions = starterIntakeQuestions(category);
  const inputClass =
    'w-full rounded-xl border border-transparent bg-neutral-50 px-3.5 py-2.5 text-sm ring-1 ring-neutral-200/80 text-neutral-900 placeholder:text-neutral-400 focus:border-[#D8EC36] focus:outline-none focus:ring-2 focus:ring-[#D8EC36]/40 disabled:bg-neutral-50 disabled:text-neutral-500 dark:border-neutral-700 dark:bg-[#161616] dark:text-neutral-100 dark:disabled:bg-neutral-900';

  return (
    <div className="mx-auto max-w-2xl text-center">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3.5 py-1.5 text-xs font-semibold text-neutral-700 shadow-sm backdrop-blur dark:bg-neutral-900/80 dark:text-neutral-200">
        Step 2 of {INTAKE_STEP_TOTAL} · {categoryLabel}
      </span>
      <h2 className="mt-3 text-2xl font-bold tracking-tight text-neutral-900 dark:text-white sm:text-4xl">
        Tell us about {domainLabel}
      </h2>
      <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
        Answer what you like. Anything you skip, we will decide for you, and you can change it afterwards.
      </p>

      <form
        className="mt-6 space-y-5 rounded-3xl bg-white p-6 text-left shadow-xl shadow-black/5 ring-1 ring-neutral-200/70 dark:bg-[#161616] dark:ring-neutral-800"
        onSubmit={(e) => {
          e.preventDefault();
          onContinue();
        }}
      >
        {questions.map((q, i) => {
          const f = form.fields[q.key];
          const decided = f?.decided ?? false;
          const id = `intake-${q.key}`;
          return (
            <div key={q.key}>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor={id} className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  {i + 1}. {q.label}
                </label>
                <button
                  type="button"
                  onClick={() => onChange(toggleDecided(form, q.key))}
                  aria-pressed={decided}
                  className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition ${
                    decided
                      ? 'border-[#D8EC36] bg-[#D8EC36]/40 text-[#2f3a00] dark:text-[#D8EC36]'
                      : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800'
                  }`}
                >
                  {decided ? 'We will decide' : 'Decide for me'}
                </button>
              </div>
              <input
                id={id}
                value={decided ? '' : f?.value ?? ''}
                disabled={decided}
                onChange={(e) => onChange(setFieldValue(form, q.key, e.target.value))}
                placeholder={decided ? 'We will choose this for you' : q.placeholder}
                maxLength={INTAKE_ANSWER_MAX}
                autoComplete="off"
                className={`mt-2 ${inputClass}`}
              />
              {q.choices && !decided ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {q.choices.map((choice) => (
                    <button
                      key={choice}
                      type="button"
                      onClick={() => onChange(setFieldValue(form, q.key, choice))}
                      className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                        f?.value === choice
                          ? 'border-[#D8EC36] bg-[#D8EC36]/40 text-[#2f3a00] dark:text-[#D8EC36]'
                          : 'border-neutral-200 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800'
                      }`}
                    >
                      {choice}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}

        <details className="rounded-2xl bg-neutral-50 p-3.5 dark:bg-neutral-900">
          <summary className="cursor-pointer text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            Add contact details (optional)
          </summary>
          <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-400">
            Anything you add here can appear on your published website. Leave it empty and nothing is shown.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="intake-phone" className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Phone<span className="font-normal text-neutral-500 dark:text-neutral-400"> (optional)</span></label>
              <input
                id="intake-phone"
                value={form.contact.phone}
                onChange={(e) => onChange(setContactValue(form, 'phone', e.target.value))}
                placeholder="e.g. +44 113 496 0000"
                maxLength={40}
                autoComplete="off"
                className={`mt-1 ${inputClass}`}
              />
            </div>
            <div>
              <label htmlFor="intake-hours" className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Opening hours<span className="font-normal text-neutral-500 dark:text-neutral-400"> (optional)</span></label>
              <input
                id="intake-hours"
                value={form.contact.hours}
                onChange={(e) => onChange(setContactValue(form, 'hours', e.target.value))}
                placeholder="e.g. Mon–Fri 9am–6pm"
                maxLength={160}
                autoComplete="off"
                className={`mt-1 ${inputClass}`}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="intake-address" className="text-xs font-medium text-neutral-700 dark:text-neutral-300">Address<span className="font-normal text-neutral-500 dark:text-neutral-400"> (optional)</span></label>
              <input
                id="intake-address"
                value={form.contact.address}
                onChange={(e) => onChange(setContactValue(form, 'address', e.target.value))}
                placeholder="e.g. 12 High Street, Leeds"
                maxLength={160}
                autoComplete="off"
                className={`mt-1 ${inputClass}`}
              />
            </div>
          </div>
        </details>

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
