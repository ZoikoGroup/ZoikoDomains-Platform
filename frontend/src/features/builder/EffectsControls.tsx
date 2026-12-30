'use client';

import React, { useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { STARTER_ANIMATIONS, type StarterAnimation, type StarterBlockStyle, type StarterPageContent } from '@zoiko/shared';
import { Button } from '@/components/ui/Button';

const ANIMATION_LABELS: Record<StarterAnimation, string> = {
  none: 'None',
  fade: 'Fade in',
  'slide-up': 'Slide up',
  'slide-left': 'Slide in from left',
  'slide-right': 'Slide in from right',
  zoom: 'Zoom in',
  'slide-down': 'Slide down',
  'zoom-out': 'Zoom out (shrink in)',
  flip: 'Flip in',
  rotate: 'Rotate in',
  pulse: 'Pulse (loop)',
  float: 'Float up & down (loop)',
  bounce: 'Bounce (loop)',
  'fade-pulse': 'Fade in & out (loop)',
};

const selectClass =
  'w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100';

function ImagePicker({
  value,
  label,
  onPick,
  onClear,
  pickImage,
  onError,
}: {
  value?: string | null;
  label: string;
  onPick: (dataUrl: string) => void;
  onClear: () => void;
  pickImage: (file: File) => Promise<string>;
  onError: (message: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        ref={ref}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setBusy(true);
          try {
            onPick(await pickImage(file));
          } catch (err) {
            onError(err instanceof Error ? err.message : 'Unable to use that image');
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button type="button" variant="secondary" disabled={busy} onClick={() => ref.current?.click()}>
        <ImagePlus className="mr-1.5 h-3.5 w-3.5" />
        {value ? `Replace ${label}` : `Upload ${label}`}
      </Button>
      {value && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value} alt={label} className="h-9 w-14 rounded border border-neutral-200 object-cover dark:border-neutral-700" />
          <Button type="button" variant="secondary" onClick={onClear}>
            Remove
          </Button>
        </>
      )}
    </div>
  );
}

/** Whole-page background picture and the entrance animation used by every block. */
export function PageEffectsControls({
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
  return (
    <div className="space-y-2.5 border-t border-neutral-200 pt-3 dark:border-neutral-800">
      <span className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">Page effects</span>
      <div>
        <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Background picture</label>
        <ImagePicker
          value={draft.backgroundImageDataUrl}
          label="Background"
          pickImage={pickImage}
          onError={onError}
          onPick={(url) => onChange({ ...draft, backgroundImageDataUrl: url })}
          onClear={() => {
            const { backgroundImageDataUrl: _b, backgroundOverlayPct: _o, ...rest } = draft;
            onChange(rest as StarterPageContent);
          }}
        />
      </div>
      <div>
        <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Browser tab icon (favicon)</label>
        <ImagePicker
          value={draft.faviconDataUrl ?? undefined}
          label="Favicon"
          pickImage={pickImage}
          onError={onError}
          onPick={(url) => onChange({ ...draft, faviconDataUrl: url })}
          onClear={() => {
            const { faviconDataUrl: _f, ...rest } = draft;
            onChange(rest as StarterPageContent);
          }}
        />
      </div>
      {draft.backgroundImageDataUrl && (
        <div>
          <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
            Fade over picture ({draft.backgroundOverlayPct ?? 40}%) — higher makes text easier to read
          </label>
          <input
            type="range"
            min={0}
            max={80}
            step={5}
            value={draft.backgroundOverlayPct ?? 40}
            onChange={(e) => onChange({ ...draft, backgroundOverlayPct: Number(e.target.value) })}
            aria-label="Background fade"
            className="w-full"
          />
        </div>
      )}
      <div>
        <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Animation for the whole page</label>
        <select
          value={draft.animation ?? 'none'}
          onChange={(e) => {
            const v = e.target.value as StarterAnimation;
            if (v === 'none') {
              const { animation: _a, ...rest } = draft;
              onChange(rest as StarterPageContent);
            } else onChange({ ...draft, animation: v });
          }}
          aria-label="Page animation"
          className={selectClass}
        >
          {STARTER_ANIMATIONS.map((a) => (
            <option key={a} value={a}>
              {ANIMATION_LABELS[a]}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/** Animation and background picture for the one selected block. */
export function BlockEffectsControls({
  style,
  pageAnimation,
  onChange,
  pickImage,
  onError,
  showBackground = true,
  showAnimation = true,
}: {
  showBackground?: boolean;
  /** The header and the footer never animate, so their settings leave the choice out. */
  showAnimation?: boolean;
  style: StarterBlockStyle;
  pageAnimation?: StarterAnimation;
  onChange: (patch: Partial<StarterBlockStyle>) => void;
  pickImage: (file: File) => Promise<string>;
  onError: (message: string) => void;
}) {
  return (
    <div className="space-y-2">
      {showAnimation && (
      <div>
        <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Animation</label>
        <select
          value={style.animation ?? ''}
          onChange={(e) => onChange({ animation: e.target.value === '' ? undefined : (e.target.value as StarterAnimation) })}
          aria-label="Block animation"
          className={selectClass}
        >
          <option value="">Same as page ({ANIMATION_LABELS[pageAnimation ?? 'none']})</option>
          {STARTER_ANIMATIONS.map((a) => (
            <option key={a} value={a}>
              {ANIMATION_LABELS[a]}
            </option>
          ))}
        </select>
      </div>
      )}
      {showBackground && (
      <div>
        <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Background picture</label>
        <ImagePicker
          value={style.bgImageDataUrl}
          label="Picture"
          pickImage={pickImage}
          onError={onError}
          onPick={(url) => onChange({ bgImageDataUrl: url })}
          onClear={() => onChange({ bgImageDataUrl: undefined })}
        />
      </div>
      )}
    </div>
  );
}
