'use client';

import { Loader2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { drawStarterImages, type DrawnStarterImage, type StarterImageSlot } from '../../lib/domain-api';

const SLOT_COPY: Record<StarterImageSlot, { button: string; hint: string; example: string }> = {
  hero: {
    button: 'Draw the main picture with AI',
    hint: 'Describe the picture you want. Leave it empty and it is drawn to suit your page.',
    example: 'a sunny bakery counter with fresh bread',
  },
  gallery: {
    button: 'Draw gallery photos with AI',
    hint: 'Describe what the photos should show. Each one gets a different angle.',
    example: 'our dishes, the dining room and the chefs at work',
  },
  card: {
    button: 'Draw this picture with AI',
    hint: 'Describe the picture, or leave it empty to draw it from the card title.',
    example: 'a close-up of freshly baked croissants',
  },
  background: {
    button: 'Draw a background with AI',
    hint: 'Describe the feel of the background, or leave it empty for something soft in your colours.',
    example: 'soft warm gradient with gentle shapes',
  },
};

/**
 * "Draw with AI" for a picture spot: the customer describes what they want (or leaves it empty and the picture is
 * drawn to match the page), looks at the result, and keeps the pictures they like. Nothing changes on the page until
 * they press Use.
 */
export function AiImagePanel({
  domainId,
  slot,
  maxCount = 1,
  subject,
  saveFirst,
  onUse,
  onError,
  testId,
}: {
  domainId: string;
  slot: StarterImageSlot;
  /** How many pictures can be used at once (gallery: the free spots). */
  maxCount?: number;
  subject?: string;
  /** Saves the page first, so the picture is drawn to suit what is on it now. Returns false when it could not. */
  saveFirst: () => Promise<boolean>;
  onUse: (images: DrawnStarterImage[]) => void;
  onError: (message: string) => void;
  testId?: string;
}) {
  const copy = SLOT_COPY[slot];
  const [open, setOpen] = useState(false);
  const [idea, setIdea] = useState('');
  const [count, setCount] = useState(Math.max(1, Math.min(maxCount, slot === 'gallery' ? 3 : 1)));
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<DrawnStarterImage[]>([]);
  const [allowance, setAllowance] = useState<{ used: number; limit: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setNote(null);
    try {
      if (!(await saveFirst())) return;
      const r = await drawStarterImages(domainId, {
        slot,
        ...(idea.trim() ? { idea: idea.trim() } : {}),
        count: Math.min(count, Math.max(1, maxCount)),
        ...(subject ? { subject } : {}),
      });
      setAllowance({ used: r.used, limit: r.dailyLimit });
      if (r.images.length === 0) {
        setNote(r.message ?? 'I could not draw that picture just now. Please try again.');
        return;
      }
      setResults(r.images);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not draw the picture';
      setNote(msg);
      onError(msg);
    } finally {
      setBusy(false);
    }
  }

  if (maxCount <= 0) return null;

  return (
    <div data-testid={testId ?? `ai-image-${slot}`} className="rounded-lg border border-violet-200 bg-violet-50/60 p-2 dark:border-violet-900/50 dark:bg-violet-950/20">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 text-left text-xs font-medium text-violet-800 dark:text-violet-300"
      >
        <Sparkles className="h-3.5 w-3.5" /> {copy.button}
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <p className="m-0 text-[11px] text-neutral-600 dark:text-neutral-400">{copy.hint}</p>
          <textarea
            value={idea}
            onChange={(e) => setIdea(e.target.value.slice(0, 240))}
            rows={2}
            placeholder={`For example: ${copy.example}`}
            aria-label="Describe the picture"
            className="w-full resize-none rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
          />
          <div className="flex flex-wrap items-center gap-2">
            {slot === 'gallery' && maxCount > 1 && (
              <label className="flex items-center gap-1 text-[11px] text-neutral-600 dark:text-neutral-400">
                Pictures
                <select
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                  className="rounded border border-neutral-200 bg-white px-1 py-0.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
                >
                  {Array.from({ length: maxCount }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              onClick={run}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-700 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {busy ? 'Drawing… this takes about 10 seconds' : results.length ? 'Draw again' : 'Draw'}
            </button>
            {allowance && (
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                {allowance.used} of {allowance.limit} pictures used today
              </span>
            )}
          </div>
          {note && <p role="status" className="m-0 text-[11px] text-red-600 dark:text-red-400">{note}</p>}
          {results.length > 0 && (
            <div className="space-y-2">
              <div className={`grid gap-1.5 ${results.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {results.map((img, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={i} src={img.dataUrl} alt={img.alt || `Drawn picture ${i + 1}`} className="aspect-video w-full rounded border border-neutral-200 object-cover dark:border-neutral-700" />
                ))}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onUse(results);
                    setResults([]);
                    setOpen(false);
                  }}
                  className="rounded-lg bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900"
                >
                  Use {results.length > 1 ? 'these' : 'this'}
                </button>
                <button type="button" onClick={() => setResults([])} className="text-xs font-medium text-neutral-600 hover:underline dark:text-neutral-400">
                  Discard
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
