'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Link2, X } from 'lucide-react';

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;

/** Pull addresses out of typed or pasted text ("Name <a@b.com>, c@d.com"). */
function parseAddresses(text: string): string[] {
  return text
    .split(/[,;\s]+/)
    .map((t) => t.replace(/^.*</, '').replace(/>.*$/, '').trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Recipient field: each address becomes a chip after Enter, comma, space, semicolon, Tab or
 * leaving the field. Backspace on an empty field edits the last chip. Invalid addresses show red.
 */
export function RecipientInput({
  label,
  value,
  onChange,
  autoFocus,
  trailing,
}: {
  label: string;
  value: string[];
  onChange: (v: string[]) => void;
  autoFocus?: boolean;
  trailing?: React.ReactNode;
}) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);

  function commit(raw = text) {
    const add = parseAddresses(raw).filter((a) => !value.includes(a));
    if (add.length) onChange([...value, ...add]);
    setText('');
  }

  return (
    <div className="flex items-start gap-2 border-b border-[var(--wm-line2)] py-1.5" onClick={() => ref.current?.focus()}>
      <span className="pt-1.5 text-[13.5px] text-[var(--wm-muted)]">{label}:</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {value.map((a, i) => {
          const ok = EMAIL.test(a);
          return (
            <span
              key={a}
              title={ok ? a : 'This address looks wrong'}
              className={`inline-flex max-w-full items-center gap-1 rounded-full border py-0.5 pl-2.5 pr-1 text-[13px] ${
                ok
                  ? 'border-[var(--wm-line)] bg-[var(--wm-hover2)] text-[var(--wm-text)]'
                  : 'border-[#fca5a5] bg-[#fef2f2] text-[#b91c1c]'
              }`}
            >
              <span className="truncate">{a}</span>
              <button
                type="button"
                aria-label={`Remove ${a}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(value.filter((_, j) => j !== i));
                }}
                className="rounded-full p-0.5 opacity-60 hover:bg-black/10 hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          );
        })}
        <input
          ref={ref}
          value={text}
          autoFocus={autoFocus}
          aria-label={label}
          onChange={(e) => {
            const v = e.target.value;
            if (/[,;\s]$/.test(v)) commit(v);
            else setText(v);
          }}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === 'Tab') && text.trim()) {
              e.preventDefault();
              commit();
            } else if (e.key === 'Backspace' && !text && value.length) {
              e.preventDefault();
              setText(value[value.length - 1]!);
              onChange(value.slice(0, -1));
            }
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData('text');
            if (/[,;\s]/.test(pasted.trim())) {
              e.preventDefault();
              commit(text + pasted);
            }
          }}
          onBlur={() => text.trim() && commit()}
          className="h-8 min-w-[140px] flex-1 bg-transparent text-[14px] text-[var(--wm-text)] outline-none"
        />
      </div>
      {trailing && <div className="flex items-center gap-2 pt-1.5">{trailing}</div>}
    </div>
  );
}

/** In-app dialog for inserting a link (replaces the browser prompt). */
export function LinkDialog({
  initialText,
  onCancel,
  onSave,
}: {
  initialText: string;
  onCancel: () => void;
  onSave: (text: string, url: string) => void;
}) {
  const [text, setText] = useState(initialText);
  const [url, setUrl] = useState('https://');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    let u = url.trim();
    if (/^[\w.-]+@[\w.-]+\.\w+$/.test(u)) u = `mailto:${u}`;
    else if (!/^[a-z]+:/i.test(u)) u = `https://${u}`;
    if (!/^(https?:\/\/[^\s]+\.[^\s]+|mailto:[^\s]+@[^\s]+)$/i.test(u)) return setError('Enter a web address (https://…) or an email address.');
    onSave(text.trim() || u.replace(/^mailto:/, ''), u);
  }

  const input =
    'mt-1.5 h-10 w-full rounded-[8px] border border-[var(--wm-line)] bg-transparent px-3 text-[14px] text-[var(--wm-text)] outline-none focus:border-[var(--wm-dot)]';
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[var(--wm-overlay)] p-4" onMouseDown={onCancel}>
      <form
        onSubmit={submit}
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] rounded-[14px] border border-[var(--wm-line)] bg-[var(--wm-panel)] p-5 shadow-2xl"
      >
        <div className="mb-4 flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[var(--wm-chip)] text-[var(--wm-ink)]">
            <Link2 className="h-4 w-4" />
          </span>
          <h2 className="flex-1 text-[16px] font-semibold text-[var(--wm-text)]">Insert link</h2>
          <button type="button" aria-label="Close" onClick={onCancel} className="rounded-[6px] p-1 text-[var(--wm-muted)] hover:bg-[var(--wm-hover2)]">
            <X className="h-4 w-4" />
          </button>
        </div>
        <label className="block text-[13px] font-medium text-[var(--wm-text2)]">
          Text to show
          <input className={input} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Our website" />
        </label>
        <label className="mt-3 block text-[13px] font-medium text-[var(--wm-text2)]">
          Web address or email
          <input
            className={input}
            value={url}
            autoFocus
            onChange={(e) => {
              setUrl(e.target.value);
              setError(null);
            }}
            onFocus={(e) => e.target.select()}
          />
        </label>
        {error && <p className="mt-2 text-[12.5px] text-[#dc2626]">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="h-9 rounded-[8px] border border-[var(--wm-line)] px-4 text-[13.5px] font-medium text-[var(--wm-text2)] hover:bg-[var(--wm-hover)]">
            Cancel
          </button>
          <button type="submit" className="h-9 rounded-[8px] bg-[var(--wm-accent)] px-5 text-[13.5px] font-semibold text-[#171717] hover:bg-[var(--wm-accent-hover)]">
            Insert
          </button>
        </div>
      </form>
    </div>
  );
}

const EMOJI: Record<string, string[]> = {
  Smileys: '😀 😃 😄 😁 😆 😅 😂 🤣 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤪 🤗 🤔 🤨 😐 😑 😶 🙄 😏 😬 😌 😔 😴 😷 🤒 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😲 😳 🥺 😢 😭 😱 😤 😡 🤯'.split(' '),
  Gestures: '👍 👎 👌 ✌️ 🤞 🤝 👏 🙌 👐 🙏 💪 👋 🤙 👉 👈 👆 👇 ☝️ ✋ 🖐️ 🫶 ✍️'.split(' '),
  Hearts: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 💕 💖 💗 💓 💞 💯 ✨ ⭐ 🌟 🔥 🎉 🎊'.split(' '),
  Work: '✅ ☑️ ❌ ⚠️ ❗ ❓ 📌 📎 📅 📆 ⏰ ⌛ 📧 📨 📩 📤 📥 💼 📁 📂 📊 📈 📉 💡 🔒 🔑 🌐 💻 📱 ☎️ 💰 💳 🧾 🚀 🏆'.split(' '),
  Nature: '☀️ 🌤️ ⛅ 🌧️ ⛈️ ❄️ 🌈 🌸 🌹 🌻 🌴 🍀 🍎 🍕 🍔 ☕ 🍰 🎂 🐶 🐱'.split(' '),
};

export function EmojiPicker({ onPick, onClose }: { onPick: (e: string) => void; onClose: () => void }) {
  const [tab, setTab] = useState(Object.keys(EMOJI)[0]!);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="fixed inset-0 z-[55]" onMouseDown={onClose} />
      <div
        onMouseDown={(e) => e.preventDefault()}
        className="absolute bottom-12 left-2 z-[56] w-[300px] rounded-[12px] border border-[var(--wm-line)] bg-[var(--wm-panel)] p-2 shadow-2xl"
      >
        <div className="mb-1.5 flex gap-1 overflow-x-auto">
          {Object.keys(EMOJI).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`shrink-0 rounded-[6px] px-2 py-1 text-[12px] font-medium ${
                tab === k ? 'bg-[var(--wm-chip)] text-[var(--wm-ink)]' : 'text-[var(--wm-muted)] hover:bg-[var(--wm-hover2)]'
              }`}
            >
              {k}
            </button>
          ))}
        </div>
        <div className="grid max-h-[200px] grid-cols-8 gap-0.5 overflow-y-auto">
          {EMOJI[tab]!.map((e) => (
            <button key={e} type="button" onClick={() => onPick(e)} className="flex h-8 w-8 items-center justify-center rounded-[6px] text-[19px] hover:bg-[var(--wm-hover2)]">
              {e}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** Signature editor shown in Settings. */
export function SignatureEditor({ value, onSave }: { value: { text: string; auto: boolean }; onSave: (v: { text: string; auto: boolean }) => void }) {
  const [text, setText] = useState(value.text);
  const [auto, setAuto] = useState(value.auto);
  const dirty = text !== value.text || auto !== value.auto;
  return (
    <div className="px-2">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        maxLength={2000}
        placeholder={'e.g.\nYour name\nYour company · yourdomain.com'}
        className="w-full resize-y rounded-[8px] border border-[var(--wm-line)] bg-transparent p-2.5 text-[13px] leading-relaxed text-[var(--wm-text)] outline-none placeholder:text-[var(--wm-faint)] focus:border-[var(--wm-dot)]"
      />
      <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-[13px] text-[var(--wm-text2)]">
        <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="h-4 w-4 accent-[#65a30d]" />
        Add automatically to new emails, replies and forwards
      </label>
      <button
        type="button"
        disabled={!dirty}
        onClick={() => onSave({ text: text.trim(), auto })}
        className="mt-2.5 h-8 rounded-[8px] bg-[var(--wm-accent)] px-4 text-[13px] font-semibold text-[#171717] hover:bg-[var(--wm-accent-hover)] disabled:opacity-40"
      >
        Save signature
      </button>
    </div>
  );
}

/** Small in-app Yes / No question. */
export function ConfirmDialog({
  title,
  message,
  yes = 'Yes',
  no = 'No',
  danger = false,
  onYes,
  onNo,
}: {
  title: string;
  message: string;
  yes?: string;
  no?: string;
  danger?: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onNo();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onNo]);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[var(--wm-overlay)] p-4" onMouseDown={onNo}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-[380px] rounded-[14px] border border-[var(--wm-line)] bg-[var(--wm-panel)] p-5 shadow-2xl"
      >
        <h2 className="text-[16px] font-semibold text-[var(--wm-text)]">{title}</h2>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--wm-muted)]">{message}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onNo}
            autoFocus
            className="h-9 rounded-[8px] border border-[var(--wm-line)] px-5 text-[13.5px] font-medium text-[var(--wm-text2)] hover:bg-[var(--wm-hover)]"
          >
            {no}
          </button>
          <button
            type="button"
            onClick={onYes}
            className={`h-9 rounded-[8px] px-5 text-[13.5px] font-semibold ${
              danger ? 'bg-[#dc2626] text-white hover:bg-[#b91c1c]' : 'bg-[var(--wm-accent)] text-[#171717] hover:bg-[var(--wm-accent-hover)]'
            }`}
          >
            {yes}
          </button>
        </div>
      </div>
    </div>
  );
}
