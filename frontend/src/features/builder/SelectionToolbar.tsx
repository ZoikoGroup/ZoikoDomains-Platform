'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bold, Crop, ImagePlus, Italic, Minus, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { StarterBlockStyle } from '@zoiko/shared';
import { ColorPopover } from './ColorPopover';

/**
 * A small bar above the element selected in the preview: delete, bold, italic, colour, size, and a shortcut to ask
 * the chat to change it. It uses the same style settings as Edit Fields, so the two stay in step.
 */
export function SelectionToolbar({
  active,
  selectionKey,
  style,
  defaultSizePx,
  onStyle,
  onDelete,
  onAsk,
  mode = 'text',
  boxLabel = 'Section',
  onReplace,
  onCrop,
  onDraw,
}: {
  active: boolean;
  /** Changes when a different element is selected, so the colour panel closes. */
  selectionKey: string;
  style: StarterBlockStyle;
  defaultSizePx: number;
  onStyle: (patch: Partial<StarterBlockStyle>) => void;
  onDelete?: () => void;
  onAsk: () => void;
  /** 'section' is for a whole outer section: text colour, background colour and Ask Zalfie. */
  mode?: 'text' | 'section' | 'image';
  boxLabel?: string;
  /** Picture bar ('image' mode): choose another picture, crop it, or draw one with AI (only when drawing is switched on). */
  onReplace?: () => void;
  onCrop?: () => void;
  onDraw?: () => void;
}) {
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const [colorOpen, setColorOpen] = useState(false);
  const [bgOpen, setBgOpen] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setColorOpen(false);
    setBgOpen(false);
  }, [selectionKey]);

  // Follow the selected element (it has the yellow outline) as the preview scrolls or changes.
  useEffect(() => {
    if (!active) {
      setPos(null);
      return;
    }
    const measure = () => {
      const el = (document.querySelector('[data-builder-preview] .zf-part-sel') as HTMLElement | null) ?? document.querySelector('[data-builder-preview] .outline.outline-2, [data-builder-preview] [class~="ring-4"], [data-builder-preview] [class~="ring-inset"][class~="ring-2"]') as HTMLElement | null;
      const box = document.querySelector('[data-builder-preview]') as HTMLElement | null;
      if (!el || !box) {
        setPos((p) => (p ? null : p));
        return;
      }
      // Zalfie is drawn zoomed; the bar lives inside the same zoomed area so its coordinates match the element's.
      const zoomHost = (box.closest('[data-zalfie-zoom]') as HTMLElement | null) ?? document.body;
      setHost((h) => (h === zoomHost ? h : zoomHost));
      const r = el.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      // Hide when the element has scrolled out of the preview.
      if (r.bottom < b.top + 8 || r.top > b.bottom - 8) {
        setPos((p) => (p ? null : p));
        return;
      }
      const barH = 44;
      const below = r.top - barH - 6 < b.top;
      // A tall outer section keeps the bar inside its top edge while it scrolls; small elements put it below.
      const tall = mode === 'section';
      const top = Math.round(
        tall
          ? Math.max(r.top - barH - 6, Math.min(b.top + 8, r.bottom - barH - 8))
          : below
            ? Math.min(r.bottom + 6, b.bottom - barH - 6)
            : r.top - barH - 6,
      );
      const width = barRef.current?.offsetWidth ?? 330;
      const left = Math.round(Math.max(b.left + 6, Math.min(r.left, b.right - width - 6)));
      // Ignore small moves, so an element that pulses or wobbles (an animation) does not make the bar jitter.
      setPos((p) => (p && p.below === below && Math.abs(p.left - left) < 10 && Math.abs(p.top - top) < 10 ? p : { left, top, below }));
    };
    measure();
    const id = window.setInterval(measure, 120);
    return () => window.clearInterval(id);
  }, [active, selectionKey, mode]);

  if (!active || !pos || !host || typeof document === 'undefined') return null;

  const btn = 'flex size-8 items-center justify-center rounded-md text-neutral-700 transition hover:bg-neutral-100';
  const on = 'bg-neutral-900 text-white hover:bg-neutral-800';
  const size = style.fontSizePx ?? defaultSizePx;
  const stop = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).tagName !== 'INPUT') e.preventDefault();
  }; // keep the selection (and any typing) where it is

  return createPortal(
    <div
      ref={barRef}
      onMouseDown={stop}
      role="toolbar"
      aria-label="Edit the selected element"
      style={{ position: 'fixed', left: pos.left, top: pos.top, zIndex: 60 }}
      className="flex h-11 items-center gap-0.5 rounded-xl border border-neutral-200 bg-white px-1.5 shadow-[0_8px_30px_rgba(20,26,16,0.18)]"
    >
      {mode === 'image' ? (
        <>
          <span className="px-2 text-[12px] font-semibold text-neutral-600">Picture</span>
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-neutral-200" />
          {onReplace && (
            <button type="button" title="Replace the picture" aria-label="Replace the picture" onClick={onReplace} className={btn}>
              <ImagePlus className="h-4 w-4" />
            </button>
          )}
          {onCrop && (
            <button type="button" title="Crop" aria-label="Crop" onClick={onCrop} className={btn}>
              <Crop className="h-4 w-4" />
            </button>
          )}
          {onDraw && (
            <button type="button" title="Draw a picture with AI" aria-label="Draw a picture with AI" onClick={onDraw} className={btn}>
              <Sparkles className="h-4 w-4 text-violet-600" />
            </button>
          )}
          {onDelete && (
            <button type="button" title="Remove the picture" aria-label="Remove the picture" onClick={onDelete} className={`${btn} hover:!bg-red-50 hover:!text-red-600`}>
              <Trash2 className="h-4 w-4" />
            </button>
          )}
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-neutral-200" />
        </>
      ) : mode === 'section' ? (
        <>
          <span className="px-2 text-[12px] font-semibold text-neutral-600">{boxLabel}</span>
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-neutral-200" />
          {onDelete && (
            <>
              <button type="button" title="Delete" aria-label="Delete" onClick={onDelete} className={`${btn} hover:!bg-red-50 hover:!text-red-600`}>
                <Trash2 className="h-4 w-4" />
              </button>
              <span aria-hidden="true" className="mx-1 h-5 w-px bg-neutral-200" />
            </>
          )}
          <div className="relative">
            <button type="button" title="Text colour" aria-label="Text colour" aria-expanded={colorOpen} onClick={() => { setBgOpen(false); setColorOpen((v) => !v); }} className={`${btn} w-auto gap-1 px-2 text-[12px] font-medium`}>
              <span className="size-4 rounded-full border border-neutral-300" style={{ background: style.color || '#171717' }} /> Text
            </button>
            {colorOpen && <ColorPopover value={style.color} onChange={(c) => onStyle({ color: c })} onReset={() => { onStyle({ color: undefined }); setColorOpen(false); }} />}
          </div>
          <div className="relative">
            <button type="button" title="Background colour" aria-label="Background colour" aria-expanded={bgOpen} onClick={() => { setColorOpen(false); setBgOpen((v) => !v); }} className={`${btn} w-auto gap-1 px-2 text-[12px] font-medium`}>
              <span className="size-4 rounded-full border border-neutral-300" style={{ background: style.bgColor || '#ffffff' }} /> Background
            </button>
            {bgOpen && <ColorPopover value={style.bgColor} onChange={(c) => onStyle({ bgColor: c })} onReset={() => { onStyle({ bgColor: undefined }); setBgOpen(false); }} />}
          </div>
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-neutral-200" />
        </>
      ) : (
        <>
      {onDelete && (
        <>
          <button type="button" title="Delete" aria-label="Delete" onClick={onDelete} className={`${btn} hover:!bg-red-50 hover:!text-red-600`}>
            <Trash2 className="h-4 w-4" />
          </button>
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-neutral-200" />
        </>
      )}
      <button type="button" title="Bold" aria-label="Bold" aria-pressed={Boolean(style.bold)} onClick={() => onStyle({ bold: !style.bold })} className={`${btn} ${style.bold ? on : ''}`}>
        <Bold className="h-4 w-4" />
      </button>
      <button type="button" title="Italic" aria-label="Italic" aria-pressed={Boolean(style.italic)} onClick={() => onStyle({ italic: !style.italic })} className={`${btn} ${style.italic ? on : ''}`}>
        <Italic className="h-4 w-4" />
      </button>
      <div className="relative">
        <button type="button" title="Text colour" aria-label="Text colour" aria-expanded={colorOpen} onClick={() => setColorOpen((v) => !v)} className={btn}>
          <span className="size-4 rounded-full border border-neutral-300" style={{ background: style.color || '#111111' }} />
        </button>
        {colorOpen && <ColorPopover value={style.color} onChange={(c) => onStyle({ color: c })} onReset={() => { onStyle({ color: undefined }); setColorOpen(false); }} />}
      </div>
      <span aria-hidden="true" className="mx-1 h-5 w-px bg-neutral-200" />
      <button type="button" title="Smaller text" aria-label="Smaller text" onClick={() => onStyle({ fontSizePx: Math.max(12, size - 2) })} className={btn}>
        <Minus className="h-4 w-4" />
      </button>
      <span className="w-7 text-center text-[11px] font-semibold tabular-nums text-neutral-600" title="Text size in pixels">{size}</span>
      <button type="button" title="Larger text" aria-label="Larger text" onClick={() => onStyle({ fontSizePx: Math.min(72, size + 2) })} className={btn}>
        <Plus className="h-4 w-4" />
      </button>
        </>
      )}
      {mode === 'text' && <span aria-hidden="true" className="mx-1 h-5 w-px bg-neutral-200" />}
      <button type="button" title="Ask Zalfie to change this" onClick={onAsk} className="flex h-8 items-center gap-1.5 rounded-md bg-[#d8ec36] px-2.5 text-[12px] font-semibold text-[#171717] hover:brightness-105">
        <Sparkles className="h-3.5 w-3.5" /> Ask Zalfie
      </button>
    </div>,
    host,
  );
}

