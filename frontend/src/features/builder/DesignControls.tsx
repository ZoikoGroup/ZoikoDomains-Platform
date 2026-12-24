'use client';

import React, { useRef } from 'react';
import { Palette, RotateCcw, Shuffle } from 'lucide-react';
import {
  resolveStarterDesign,
  STARTER_DESIGN_FONTS,
  STARTER_DESIGN_MOODS,
  STARTER_DESIGN_RADII,
  type StarterDesign,
  type StarterDesignFontId,
  type StarterPageContent,
} from '@zoiko/shared';
import {
  nextLook,
  PALETTE_LABELS,
  sameDesign,
  setColour,
  setFont,
  setMood,
  setRadius,
  setScheme,
  startingDesign,
  withDesign,
  type PaletteKey,
} from './design';

const selectClass =
  'w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100';
const labelClass = 'mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400';
const chip = (on: boolean) =>
  `rounded-full border px-2.5 py-1 text-xs capitalize transition ${
    on
      ? 'border-neutral-900 bg-neutral-900 text-white dark:border-[#D8EC36] dark:bg-[#D8EC36] dark:text-[#171717]'
      : 'border-neutral-200 text-neutral-700 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-300'
  }`;

const PALETTE_KEYS: PaletteKey[] = ['primary', 'secondary', 'highlight', 'background', 'surface'];
const fontsFor = (role: 'heading' | 'body') =>
  STARTER_DESIGN_FONTS.filter((f) => (role === 'heading' ? true : f.suits.includes('body')));

/** Look and feel of the page: mood, fonts, colours, corners. Changing them is free and does not use the builder. */
export function DesignControls({ draft, onChange }: { draft: StarterPageContent; onChange: (next: StarterPageContent) => void }) {
  const design = draft.design;
  // What the page looked like when this panel first saw it, so "Reset" has somewhere to go back to.
  const baseline = useRef<StarterDesign | undefined>(design);
  const apply = (d: StarterDesign) => onChange(withDesign(draft, d));

  if (!design) {
    return (
      <div className="space-y-2 border-t border-neutral-200 pt-3 dark:border-neutral-800">
        <span className="flex items-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
          <Palette className="h-3.5 w-3.5" /> Look &amp; feel
        </span>
        <p className="m-0 text-xs text-neutral-500 dark:text-neutral-400">
          This page uses the original plain style. Add a look to choose fonts and colours.
        </p>
        <button
          type="button"
          onClick={() => apply(startingDesign(draft))}
          className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-800 hover:border-neutral-500 dark:border-neutral-700 dark:text-neutral-200"
        >
          Add a look
        </button>
      </div>
    );
  }

  const tokens = resolveStarterDesign(design);
  const canReset = baseline.current && !sameDesign(baseline.current, design);

  return (
    <div className="space-y-3 border-t border-neutral-200 pt-3 dark:border-neutral-800" data-testid="design-controls">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
          <Palette className="h-3.5 w-3.5" /> Look &amp; feel
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => apply(nextLook(design))}
            className="inline-flex items-center gap-1 text-xs font-medium text-neutral-800 hover:underline dark:text-[#D8EC36]"
          >
            <Shuffle className="h-3.5 w-3.5" /> Try another look
          </button>
          {canReset && (
            <button
              type="button"
              onClick={() => apply(baseline.current!)}
              className="inline-flex items-center gap-1 text-xs font-medium text-neutral-600 hover:underline dark:text-neutral-400"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </button>
          )}
        </div>
      </div>

      <div>
        <span className={labelClass}>Mood</span>
        <div className="flex flex-wrap gap-1.5">
          {STARTER_DESIGN_MOODS.map((m) => (
            <button key={m} type="button" className={chip(design.mood === m)} onClick={() => apply(setMood(design, m))}>
              {m}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {(['heading', 'body'] as const).map((role) => (
          <label key={role}>
            <span className={labelClass}>{role === 'heading' ? 'Heading font' : 'Body font'}</span>
            <select
              className={selectClass}
              value={design.fonts[role]}
              onChange={(e) => apply(setFont(design, role, e.target.value as StarterDesignFontId))}
            >
              {fontsFor(role).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.family}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>

      <div>
        <span className={labelClass}>Colours</span>
        <div className="grid grid-cols-5 gap-2">
          {PALETTE_KEYS.map((k) => (
            <label key={k} className="flex flex-col items-center gap-1 text-center" title={PALETTE_LABELS[k]}>
              <input
                type="color"
                aria-label={PALETTE_LABELS[k]}
                value={design.palette[k]}
                onChange={(e) => apply(setColour(design, k, e.target.value))}
                className="h-8 w-full cursor-pointer rounded border border-neutral-200 bg-transparent p-0 dark:border-neutral-700"
              />
              <span className="text-[10px] leading-tight text-neutral-500 dark:text-neutral-400">{PALETTE_LABELS[k]}</span>
            </label>
          ))}
        </div>
        {tokens.adjusted.length > 0 && (
          <p className="mt-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
            Adjusted slightly so text stays easy to read: {tokens.adjusted.join(', ')}.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <span className={labelClass}>Page style</span>
          <div className="flex gap-1.5">
            {(['light', 'dark'] as const).map((s) => (
              <button key={s} type="button" className={chip(design.scheme === s)} onClick={() => apply(setScheme(design, s))}>
                {s}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className={labelClass}>Corners</span>
          <div className="flex gap-1.5">
            {STARTER_DESIGN_RADII.map((r) => (
              <button key={r} type="button" className={chip(design.radius === r)} onClick={() => apply(setRadius(design, r))}>
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
