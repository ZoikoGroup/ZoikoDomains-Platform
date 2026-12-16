'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface ListSelectOption<T extends string> {
  value: T;
  label: string;
}

/**
 * A simple dropdown that matches the dashboard (green highlight instead of the browser's blue one).
 * Keyboard: Arrow keys move, Enter picks, Esc closes.
 */
export function ListSelect<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className = '',
}: {
  value: T;
  options: Array<ListSelectOption<T>>;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selectedIndex = Math.max(0, options.findIndex((o) => o.value === value));
  const selected = options[selectedIndex];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  function openList() {
    setActive(selectedIndex);
    setOpen(true);
  }

  function pick(i: number) {
    const o = options[i];
    if (o) onChange(o.value);
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return openList();
      setActive((i) => (e.key === 'ArrowDown' ? Math.min(options.length - 1, i + 1) : Math.max(0, i - 1)));
    } else if ((e.key === 'Enter' || e.key === ' ') && open) {
      e.preventDefault();
      pick(active);
    }
  }

  return (
    <div ref={rootRef} className={`relative ${className}`} onKeyDown={onKeyDown}>
      <button
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => (open ? setOpen(false) : openList())}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-[6px] border border-[#e5e5e5] bg-white pl-3 pr-2.5 text-left text-[13px] font-medium text-[#171717] focus:border-[#4d7c0f] focus:outline-none cursor-pointer"
      >
        <span className="truncate">{selected?.label}</span>
        <ChevronDown aria-hidden="true" strokeWidth={1.5} className={`h-4 w-4 shrink-0 text-[#737373] transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 z-30 mt-1 max-h-72 overflow-y-auto rounded-[8px] border border-[#e5e5e5] bg-white py-1 shadow-[0_8px_24px_rgba(0,0,0,0.14)]"
        >
          {options.map((o, i) => {
            const isSelected = o.value === value;
            return (
              <li
                key={o.value}
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(i)}
                className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-[13px] ${
                  i === active ? 'bg-[#ecfccb] text-[#3f6212]' : 'text-[#171717]'
                } ${isSelected ? 'font-semibold' : ''}`}
              >
                <span className="truncate">{o.label}</span>
                {isSelected && <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[#4d7c0f]" strokeWidth={2.2} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Select: a drop-in replacement for the native <select> that opens a green-highlighted list
 * (the browser's own list is blue and cannot be restyled). Use it exactly like <select>:
 * pass <option> children, `value` or `defaultValue`, and `onChange={(e) => e.target.value}`.
 * ---------------------------------------------------------------------------------------------- */

interface ParsedOption {
  value: string;
  label: string;
  disabled: boolean;
}

function textOf(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (React.isValidElement(node)) return textOf((node.props as { children?: React.ReactNode }).children);
  return '';
}

function parseOptions(children: React.ReactNode, out: ParsedOption[] = []): ParsedOption[] {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const props = child.props as { value?: string | number; disabled?: boolean; children?: React.ReactNode };
    if (child.type === 'option') {
      const label = textOf(props.children);
      out.push({ value: props.value !== undefined ? String(props.value) : label, label, disabled: Boolean(props.disabled) });
    } else if (child.type === React.Fragment || child.type === 'optgroup') {
      parseOptions(props.children, out);
    }
  });
  return out;
}

export interface SelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value' | 'defaultValue' | 'children'> {
  value?: string | number | readonly string[];
  defaultValue?: string | number;
  onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  children?: React.ReactNode;
}

export function Select({
  value,
  defaultValue,
  onChange,
  children,
  className = '',
  disabled,
  id,
  name,
  title,
  'aria-label': ariaLabel,
}: SelectProps) {
  const options = parseOptions(children);
  const controlled = value !== undefined;
  const [inner, setInner] = useState<string>(defaultValue !== undefined ? String(defaultValue) : (options[0]?.value ?? ''));
  const current = controlled ? String(value) : inner;
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const foundIndex = options.findIndex((o) => o.value === current);
  const selectedIndex = foundIndex >= 0 ? foundIndex : 0;
  const selected = options[selectedIndex];
  const webmail = className.includes('--wm-');
  const full = /\bw-full\b/.test(className);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  function openList() {
    if (disabled) return;
    const r = rootRef.current?.getBoundingClientRect();
    if (r) setAlignRight(r.left + r.width / 2 > window.innerWidth / 2);
    setActive(selectedIndex);
    setOpen(true);
  }

  function pick(i: number) {
    const o = options[i];
    setOpen(false);
    if (!o || o.disabled) return;
    // Behave like a native select: handlers read e.target.value and may reset it (e.target.value = '').
    const target = { value: o.value, name, id } as { value: string; name?: string; id?: string };
    onChange?.({ target, currentTarget: target } as unknown as React.ChangeEvent<HTMLSelectElement>);
    if (!controlled) setInner(target.value);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return openList();
      setActive((i) => (e.key === 'ArrowDown' ? Math.min(options.length - 1, i + 1) : Math.max(0, i - 1)));
    } else if ((e.key === 'Enter' || e.key === ' ') && open) {
      e.preventDefault();
      pick(active);
    }
  }

  const menuSkin = webmail
    ? 'border-[var(--wm-line)] bg-[var(--wm-panel,var(--wm-bg))] text-[var(--wm-text)]'
    : 'border-[#e5e5e5] bg-white text-[#171717]';

  return (
    <div ref={rootRef} className={`relative ${full ? 'block w-full' : 'inline-block align-middle'}`} onKeyDown={onKeyDown}>
      {name && <input type="hidden" name={name} value={current} />}
      <button
        type="button"
        id={id}
        title={title}
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listId}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openList())}
        className={`${className} flex items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer`}
      >
        <span className="min-w-0 truncate">
          {/* Reserves the width of the longest option so the control does not jump when the choice changes. */}
          <span aria-hidden="true" className="invisible block h-0 overflow-hidden whitespace-nowrap">
            {options.reduce((m, o) => (o.label.length > m.length ? o.label : m), '')}
          </span>
          {selected?.label ?? ''}
        </span>
        <ChevronDown aria-hidden="true" strokeWidth={1.5} className={`h-4 w-4 shrink-0 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul
          id={listId}
          role="listbox"
          className={`absolute ${alignRight ? 'right-0' : 'left-0'} z-40 mt-1 max-h-64 min-w-full w-max max-w-[320px] overflow-y-auto rounded-[8px] border py-1 text-[13px] shadow-[0_8px_24px_rgba(0,0,0,0.16)] ${menuSkin}`}
        >
          {options.map((o, i) => {
            const isSelected = i === selectedIndex;
            return (
              <li
                key={`${o.value}-${i}`}
                role="option"
                aria-selected={isSelected}
                aria-disabled={o.disabled}
                onMouseEnter={() => !o.disabled && setActive(i)}
                onClick={() => pick(i)}
                className={`flex items-center justify-between gap-3 px-3 py-1.5 ${
                  o.disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'
                } ${i === active && !o.disabled ? 'bg-[#ecfccb] text-[#3f6212]' : ''} ${isSelected ? 'font-semibold' : ''}`}
              >
                <span className="whitespace-nowrap">{o.label}</span>
                {isSelected && <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[#4d7c0f]" strokeWidth={2.2} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
