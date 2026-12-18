'use client';

import { Select } from '@/components/ui/ListSelect';
import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Paperclip,
  PenLine,
  RemoveFormatting,
  Send,
  Smile,
  Trash2,
  Underline,
  X,
} from 'lucide-react';
import { webmail } from '@/lib/webmail-api';
import { ConfirmDialog, EmojiPicker, LinkDialog, RecipientInput } from './ComposeParts';
import type { Signature } from './prefs';

export interface Draft {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  /** Plain text to start with (e.g. the quoted message of a reply). */
  text: string;
  inReplyTo?: string;
  references?: string[];
  /** Body of a saved draft being continued (already cleaned by the server). */
  html?: string;
  /** UID of the saved draft being continued, in the Drafts folder. */
  draftUid?: number;
  /** Files already in that draft. They stay on the mail server and are only referenced. */
  draftAttachments?: Array<{ index: number; filename: string; size: number }>;
}

export const EMPTY_DRAFT: Draft = { to: '', cc: '', bcc: '', subject: '', text: '' };

const MAX_ATTACH_BYTES = 15 * 1024 * 1024;
const FONTS: Array<[string, string]> = [
  ['Sans Serif', 'Arial, Helvetica, sans-serif'],
  ['Serif', 'Georgia, "Times New Roman", serif'],
  ['Monospace', '"Courier New", monospace'],
  ['Wide', '"Arial Black", sans-serif'],
  ['Narrow', '"Arial Narrow", sans-serif'],
];
// execCommand fontSize uses 1-7.
const SIZES: Array<[string, string]> = [
  ['Small', '2'],
  ['Normal', '3'],
  ['Large', '5'],
  ['Huge', '6'],
];

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;

function splitAddresses(v: string): string[] {
  return v
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function signatureHtml(text: string): string {
  return `<div data-signature="1">-- <br>${escapeHtml(text).replace(/\n/g, '<br>')}</div>`;
}

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error(`Could not read ${file.name}`));
    r.readAsDataURL(file);
  });
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Plain starting text → editor HTML; "> " quoted lines become a blockquote. */
function textToHtml(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let quote: string[] = [];
  const flush = () => {
    if (quote.length) out.push(`<blockquote>${quote.join('<br>')}</blockquote>`);
    quote = [];
  };
  for (const l of lines) {
    if (l.startsWith('>')) quote.push(escapeHtml(l.replace(/^> ?/, '')));
    else {
      flush();
      out.push(escapeHtml(l));
    }
  }
  flush();
  return out.join('<br>').replace(/<br><blockquote>/g, '<blockquote>');
}

type Mode = 'normal' | 'min' | 'max';

export function ComposeWindow({
  from,
  initial,
  signature,
  onEditSignature,
  onClose,
  onSent,
  onDraftSaved,
}: {
  from: string;
  initial: Draft;
  signature: Signature;
  /** Open the signature settings (when none is set yet). */
  onEditSignature: () => void;
  /** Closed without sending or saving (nothing written, or discarded). */
  onClose: () => void;
  onSent: () => void;
  /** Closed and kept as a draft. */
  onDraftSaved: () => void;
}) {
  const [d, setD] = useState(initial);
  const [to, setTo] = useState(() => splitAddresses(initial.to));
  const [cc, setCc] = useState(() => splitAddresses(initial.cc));
  const [bcc, setBcc] = useState(() => splitAddresses(initial.bcc));
  const [linkFor, setLinkFor] = useState<{ range: Range | null; text: string } | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const savedRange = useRef<Range | null>(null);
  const [draftUid, setDraftUid] = useState<number | undefined>(initial.draftUid);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saving, setSaving] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>('normal');
  const [showCc, setShowCc] = useState(Boolean(initial.cc));
  const [showBcc, setShowBcc] = useState(Boolean(initial.bcc));
  const [files, setFiles] = useState<File[]>([]);
  const [kept, setKept] = useState(initial.draftAttachments ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editor = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editor.current && initial.html !== undefined) {
      editor.current.innerHTML = initial.html;
    } else if (editor.current) {
      const sig = signature.auto && signature.text ? signatureHtml(signature.text) : '';
      const quoted = initial.text ? textToHtml(initial.text.replace(/^\n+/, '')) : '';
      editor.current.innerHTML = sig || quoted ? `<br>${sig ? `<br>${sig}` : ''}${quoted ? `<br>${quoted}` : ''}` : '';
    }
    if (initial.to && editor.current) {
      editor.current.focus();
      // caret at the very start, above the quote
      const sel = window.getSelection();
      const range = document.createRange();
      range.setStart(editor.current, 0);
      range.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  function exec(cmd: string, value?: string) {
    editor.current?.focus();
    document.execCommand('styleWithCSS', false, 'true');
    document.execCommand(cmd, false, value);
  }

  /** Remember where the caret is in the editor before a dialog or picker takes focus. */
  function saveSelection(): Range | null {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && editor.current?.contains(sel.anchorNode)) return sel.getRangeAt(0).cloneRange();
    return null;
  }

  function restoreSelection(range: Range | null) {
    const el = editor.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    sel?.removeAllRanges();
    if (range) sel?.addRange(range);
    else {
      const r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      sel?.addRange(r);
    }
  }

  function addLink() {
    const range = saveSelection();
    setLinkFor({ range, text: range?.toString() ?? '' });
  }

  function insertLink(text: string, url: string) {
    const target = linkFor;
    setLinkFor(null);
    restoreSelection(target?.range ?? null);
    const safeUrl = escapeHtml(url);
    if (target?.range && !target.range.collapsed && text === target.text) exec('createLink', url);
    else exec('insertHTML', `<a href="${safeUrl}">${escapeHtml(text)}</a>&nbsp;`);
  }

  function insertEmoji(e: string) {
    restoreSelection(savedRange.current);
    exec('insertText', e);
    savedRange.current = saveSelection();
  }

  function insertSignature() {
    if (!signature.text) return onEditSignature();
    const el = editor.current;
    if (!el) return;
    const existing = el.querySelector('[data-signature]');
    if (existing) existing.outerHTML = signatureHtml(signature.text);
    else {
      restoreSelection(saveSelection());
      exec('insertHTML', `<br>${signatureHtml(signature.text)}`);
    }
  }

  const total = files.reduce((n, f) => n + f.size, 0) + kept.reduce((n, k) => n + k.size, 0);

  /** Everything the editor holds, in the shape the API takes. */
  async function payload(onlyValid: boolean) {
    const keep = (l: string[]) => (onlyValid ? l.filter((a) => EMAIL.test(a)) : l);
    const el = editor.current;
    const attachments = await Promise.all(
      files.map(async (f) => ({ filename: f.name, contentType: f.type || 'application/octet-stream', contentBase64: await fileToBase64(f) })),
    );
    return {
      to: keep(to),
      cc: keep(cc),
      bcc: keep(bcc),
      subject: d.subject,
      text: el?.innerText ?? '',
      html: el?.innerHTML ? `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px">${el.innerHTML}</div>` : undefined,
      draftUid,
      keepAttachments: draftUid ? kept.map((k) => k.index) : [],
      inReplyTo: d.inReplyTo,
      references: d.references,
      attachments,
    };
  }

  /** Has the user written anything beyond the automatic signature / quoted text? */
  function hasContent(): boolean {
    if (to.length || cc.length || bcc.length || d.subject.trim() || files.length || kept.length) return true;
    const el = editor.current;
    if (!el) return false;
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[data-signature], blockquote').forEach((n) => n.remove());
    return Boolean(clone.innerText.trim());
  }

  /** Close the window, keeping what was written as a draft. */
  async function saveAndClose() {
    if (saving || busy) return;
    if (!hasContent() && !draftUid) return onClose();
    if (total > MAX_ATTACH_BYTES) return setError('Attachments can be at most 15 MB in total. Remove some to save the draft.');
    setSaving(true);
    setError(null);
    try {
      const r = await webmail.saveDraft(await payload(true));
      if (r.uid) setDraftUid(r.uid);
      onDraftSaved();
    } catch (err) {
      setError(err instanceof Error ? `Could not save the draft: ${err.message}` : 'Could not save the draft');
    } finally {
      setSaving(false);
    }
  }

  async function discardNow() {
    setConfirmDiscard(false);
    if (draftUid) await webmail.deleteDrafts([draftUid]).catch(() => undefined);
    onClose();
  }

  function discard() {
    if (hasContent() || draftUid) setConfirmDiscard(true);
    else onClose();
  }

  // Clicking anywhere outside the window (not on its own dialogs) saves it as a draft.
  const outside = useRef(saveAndClose);
  outside.current = saveAndClose;
  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (mode === 'min' || linkFor || confirmDiscard) return;
      const t = e.target as Node | null;
      if (t && boxRef.current && !boxRef.current.contains(t)) void outside.current();
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [mode, linkFor, confirmDiscard]);

  function checkBeforeSending(): boolean {
    setError(null);
    if (to.length === 0) return setError('Add at least one recipient.'), false;
    const bad = [...to, ...cc, ...bcc].find((a) => !EMAIL.test(a));
    if (bad) return setError(`“${bad}” is not a valid email address.`), false;
    if (total > MAX_ATTACH_BYTES) return setError('Attachments can be at most 15 MB in total.'), false;
    return true;
  }

  async function send() {
    if (!checkBeforeSending()) return;
    setBusy(true);
    try {
      await webmail.send(await payload(false));
      onSent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send');
    } finally {
      setBusy(false);
    }
  }


  const title = d.subject.trim() || 'New message';
  const headBtn = 'rounded-[6px] p-1.5 text-white/80 hover:bg-white/10 hover:text-white';
  const row = 'flex items-center gap-2 border-b border-[var(--wm-line2)]';
  const input = 'h-10 min-w-0 flex-1 bg-transparent text-[14px] text-[var(--wm-text)] outline-none placeholder:text-[var(--wm-faint)]';
  const tool =
    'inline-flex h-8 min-w-8 items-center justify-center rounded-[6px] px-1.5 text-[var(--wm-text2)] hover:bg-[var(--wm-hover2)] hover:text-[var(--wm-text)]';
  const sep = 'mx-1 h-5 w-px bg-[var(--wm-line)]';
  const keep = (e: React.MouseEvent) => e.preventDefault(); // keep the editor selection when clicking tools

  const frame =
    mode === 'max'
      ? 'fixed inset-0 z-50 flex items-center justify-center bg-[var(--wm-overlay)] p-4 sm:p-8'
      : 'pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-end sm:inset-x-auto sm:right-6';
  const box =
    mode === 'max'
      ? 'h-full w-full max-w-[1100px] rounded-[12px]'
      : mode === 'min'
        ? 'w-[320px] rounded-t-[12px]'
        : 'h-[100dvh] w-full sm:h-[min(640px,calc(100vh-80px))] sm:w-[580px] sm:rounded-t-[12px]';

  return (
    <div className={frame}>
      <div
        ref={boxRef}
        role="dialog"
        aria-label={title}
        className={`pointer-events-auto flex flex-col overflow-hidden border border-[var(--wm-line)] bg-[var(--wm-panel)] shadow-[0_8px_40px_rgba(0,0,0,0.25)] ${box}`}
      >
        {/* Title bar */}
        <div
          className="flex h-11 shrink-0 cursor-pointer items-center gap-1 bg-[#181a15] pl-4 pr-2"
          onClick={() => mode === 'min' && setMode('normal')}
        >
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-white">{title}</span>
          {saving && <span className="mr-1 text-[12px] text-white/70">Saving draft…</span>}
          <button
            type="button"
            aria-label={mode === 'min' ? 'Restore' : 'Minimise'}
            onClick={(e) => {
              e.stopPropagation();
              setMode(mode === 'min' ? 'normal' : 'min');
            }}
            className={headBtn}
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label={mode === 'max' ? 'Exit full screen' : 'Full screen'}
            onClick={(e) => {
              e.stopPropagation();
              setMode(mode === 'max' ? 'normal' : 'max');
            }}
            className={`${headBtn} hidden sm:block`}
          >
            {mode === 'max' ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            aria-label="Save draft and close"
            title="Save draft and close"
            onClick={(e) => {
              e.stopPropagation();
              void saveAndClose();
            }}
            className={headBtn}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className={`${mode === 'min' ? 'hidden' : 'flex'} min-h-0 flex-1 flex-col`}>
          <div className="px-4">
            <div className={row}>
              <span className="text-[13.5px] text-[var(--wm-muted)]">From:</span>
              <span className="truncate text-[13.5px] text-[var(--wm-text)]">{from}</span>
            </div>
            <RecipientInput
              label="To"
              value={to}
              onChange={setTo}
              autoFocus={to.length === 0}
              trailing={
                <>
                  {!showCc && (
                    <button type="button" onClick={() => setShowCc(true)} className="text-[12.5px] text-[var(--wm-muted)] hover:text-[var(--wm-text)]">
                      Cc
                    </button>
                  )}
                  {!showBcc && (
                    <button type="button" onClick={() => setShowBcc(true)} className="text-[12.5px] text-[var(--wm-muted)] hover:text-[var(--wm-text)]">
                      Bcc
                    </button>
                  )}
                </>
              }
            />
            {showCc && <RecipientInput label="Cc" value={cc} onChange={setCc} />}
            {showBcc && <RecipientInput label="Bcc" value={bcc} onChange={setBcc} />}
            <div className={row}>
              <input className={input} value={d.subject} onChange={(e) => setD({ ...d, subject: e.target.value })} placeholder="Subject" aria-label="Subject" />
            </div>
          </div>

          {/* Editor */}
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3" onClick={() => editor.current?.focus()}>
            <div
              ref={editor}
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label="Message"
              onKeyUp={() => (savedRange.current = saveSelection())}
              onMouseUp={() => (savedRange.current = saveSelection())}
              className="wm-editor min-h-full text-[14px] leading-relaxed text-[var(--wm-text)] outline-none"
            />
            <style>{`.wm-editor blockquote{margin:8px 0 0 4px;padding-left:10px;border-left:3px solid var(--wm-line);color:var(--wm-muted)}
.wm-editor a{color:var(--wm-ink);text-decoration:underline}.wm-editor ul{list-style:disc;padding-left:24px}.wm-editor ol{list-style:decimal;padding-left:24px}`}</style>
          </div>

          {(files.length > 0 || kept.length > 0) && (
            <ul className="flex flex-wrap gap-2 px-4 pb-2">
              {kept.map((k) => (
                <li key={`kept-${k.index}`} title="Saved with the draft" className="flex items-center gap-1.5 rounded-full bg-[var(--wm-hover2)] px-3 py-1 text-[12.5px] text-[var(--wm-text2)]">
                  <Paperclip className="h-3.5 w-3.5" /> <span className="max-w-[180px] truncate">{k.filename}</span>
                  <span className="text-[var(--wm-faint)]">{sizeLabel(k.size)}</span>
                  <button type="button" aria-label={`Remove ${k.filename}`} onClick={() => setKept(kept.filter((x) => x.index !== k.index))}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-1.5 rounded-full bg-[var(--wm-hover2)] px-3 py-1 text-[12.5px] text-[var(--wm-text2)]">
                  <Paperclip className="h-3.5 w-3.5" /> <span className="max-w-[180px] truncate">{f.name}</span>
                  <span className="text-[var(--wm-faint)]">{sizeLabel(f.size)}</span>
                  <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error && <p className="mx-4 mb-2 rounded-[8px] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#b91c1c]">{error}</p>}

          {/* Formatting toolbar */}
          <div className="flex flex-wrap items-center gap-0.5 border-t border-[var(--wm-line)] px-3 py-1.5" onMouseDown={keep}>
            <Select
              aria-label="Font"
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) exec('fontName', e.target.value);
                e.target.value = '';
              }}
              className="h-8 rounded-[6px] bg-transparent px-1 text-[12.5px] text-[var(--wm-text2)] hover:bg-[var(--wm-hover2)]"
            >
              <option value="">Sans Serif</option>
              {FONTS.map(([l, v]) => (
                <option key={l} value={v}>
                  {l}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Text size"
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) exec('fontSize', e.target.value);
                e.target.value = '';
              }}
              className="h-8 rounded-[6px] bg-transparent px-1 text-[12.5px] text-[var(--wm-text2)] hover:bg-[var(--wm-hover2)]"
            >
              <option value="">Size</option>
              {SIZES.map(([l, v]) => (
                <option key={l} value={v}>
                  {l}
                </option>
              ))}
            </Select>
            <span className={sep} />
            <button type="button" title="Bold" aria-label="Bold" onClick={() => exec('bold')} className={tool}>
              <Bold className="h-4 w-4" />
            </button>
            <button type="button" title="Italic" aria-label="Italic" onClick={() => exec('italic')} className={tool}>
              <Italic className="h-4 w-4" />
            </button>
            <button type="button" title="Underline" aria-label="Underline" onClick={() => exec('underline')} className={tool}>
              <Underline className="h-4 w-4" />
            </button>
            <label title="Text colour" className={`${tool} relative cursor-pointer`}>
              <span className="text-[13px] font-bold underline decoration-[3px] decoration-[#65a30d]">A</span>
              <input type="color" aria-label="Text colour" onChange={(e) => exec('foreColor', e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
            </label>
            <span className={sep} />
            <button type="button" title="Align left" aria-label="Align left" onClick={() => exec('justifyLeft')} className={tool}>
              <AlignLeft className="h-4 w-4" />
            </button>
            <button type="button" title="Centre" aria-label="Centre" onClick={() => exec('justifyCenter')} className={tool}>
              <AlignCenter className="h-4 w-4" />
            </button>
            <button type="button" title="Align right" aria-label="Align right" onClick={() => exec('justifyRight')} className={tool}>
              <AlignRight className="h-4 w-4" />
            </button>
            <button type="button" title="Numbered list" aria-label="Numbered list" onClick={() => exec('insertOrderedList')} className={tool}>
              <ListOrdered className="h-4 w-4" />
            </button>
            <button type="button" title="Bulleted list" aria-label="Bulleted list" onClick={() => exec('insertUnorderedList')} className={tool}>
              <List className="h-4 w-4" />
            </button>
            <button type="button" title="Indent less" aria-label="Indent less" onClick={() => exec('outdent')} className={tool}>
              <IndentDecrease className="h-4 w-4" />
            </button>
            <button type="button" title="Indent more" aria-label="Indent more" onClick={() => exec('indent')} className={tool}>
              <IndentIncrease className="h-4 w-4" />
            </button>
            <span className={sep} />
            <button type="button" title="Insert link" aria-label="Insert link" onClick={addLink} className={tool}>
              <Link2 className="h-4 w-4" />
            </button>
            <button type="button" title="Clear formatting" aria-label="Clear formatting" onClick={() => exec('removeFormat')} className={tool}>
              <RemoveFormatting className="h-4 w-4" />
            </button>
          </div>

          {/* Actions */}
          <div className="relative flex items-center gap-1 border-t border-[var(--wm-line)] px-3 py-2.5">
            <button
              type="button"
              onClick={() => void send()}
              disabled={busy}
              className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--wm-accent)] px-5 text-[13.5px] font-semibold text-[#171717] hover:bg-[var(--wm-accent-hover)] disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send
            </button>
            <button type="button" title="Attach files" aria-label="Attach files" onClick={() => fileInput.current?.click()} className={`${tool} ml-2`}>
              <Paperclip className="h-4 w-4" />
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                setFiles([...files, ...Array.from(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              title="Emoji"
              aria-label="Emoji"
              onMouseDown={(e) => {
                e.preventDefault();
                savedRange.current = saveSelection() ?? savedRange.current;
              }}
              onClick={() => setEmojiOpen((v) => !v)}
              className={tool}
            >
              <Smile className="h-4 w-4" />
            </button>
            <button
              type="button"
              title={signature.text ? 'Insert signature' : 'Set up a signature'}
              aria-label="Signature"
              onMouseDown={(e) => e.preventDefault()}
              onClick={insertSignature}
              className={tool}
            >
              <PenLine className="h-4 w-4" />
            </button>
            {emojiOpen && <EmojiPicker onPick={insertEmoji} onClose={() => setEmojiOpen(false)} />}
            <span className="ml-auto" />
            <button type="button" title="Discard" aria-label="Discard" onClick={discard} className={`${tool} hover:text-[#dc2626]`}>
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
      {confirmDiscard && (
        <ConfirmDialog
          title="Discard this message?"
          message={draftUid ? 'The message and its saved draft will be deleted. This cannot be undone.' : 'What you have written will be lost. It will not be saved to Drafts.'}
          yes="Yes, discard"
          no="No"
          danger
          onYes={() => void discardNow()}
          onNo={() => setConfirmDiscard(false)}
        />
      )}
      {linkFor && <LinkDialog initialText={linkFor.text} onCancel={() => setLinkFor(null)} onSave={insertLink} />}
    </div>
  );
}
