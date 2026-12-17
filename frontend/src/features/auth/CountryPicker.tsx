'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useFlipUp } from '@/components/ui/useFlipUp';
import { COUNTRIES, type CountryOption } from './countries';

interface CountryPickerProps {
  mode: 'country' | 'dial';
  label?: string;
  selectedCountryCode: string;
  onSelect: (country: CountryOption) => void;
  error?: string;
  compactTrigger?: boolean;
}

export function CountryPicker({
  mode,
  label,
  selectedCountryCode,
  onSelect,
  error,
  compactTrigger = false,
}: CountryPickerProps) {
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [open, setOpen] = useState(false);
  const flipUp = useFlipUp(rootRef, open, 320);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const selected = useMemo(
    () => COUNTRIES.find((c) => c.code === selectedCountryCode) ?? COUNTRIES.find((c) => c.code === 'US')!,
    [selectedCountryCode],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COUNTRIES;
    return COUNTRIES.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.dialCode.includes(q),
    );
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const selectedIdx = filtered.findIndex((c) => c.code === selected.code);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(filtered.length > 0 ? 0 : -1);
  }, [query]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    window.setTimeout(() => searchRef.current?.focus(), 20);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  function handlePick(item: CountryOption) {
    onSelect(item);
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  }

  const activeItem = activeIndex >= 0 ? filtered[activeIndex] : undefined;

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length === 0) return;
      setActiveIndex((prev) => (prev + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length === 0) return;
      setActiveIndex((prev) => (prev <= 0 ? filtered.length - 1 : prev - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex(filtered.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeItem) {
        handlePick(activeItem);
      }
    }
  }

  return (
    <div ref={rootRef} className="relative">
      {label && (
        <label
          htmlFor={id}
          className="mb-1 block text-[13px] font-medium leading-[18px] text-[#171717]"
        >
          {label}
        </label>
      )}

      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex h-9 w-full items-center justify-between gap-2 rounded-[6px] border bg-white px-3 text-left text-[13.5px] leading-[20px] text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus:outline-none cursor-pointer ${
          error
            ? 'border-[#dc2626] focus:border-[#dc2626]'
            : open
              ? 'border-[#171717] ring-2 ring-[#171717]/8'
              : 'border-[#e5e5e5] hover:border-[#d4d4d4]'
        }`}
      >
        {mode === 'country' ? (
          <span className="flex min-w-0 items-center gap-2 truncate">
            <span className="font-[family-name:var(--font-mono)] text-[11px] font-medium text-[#737373]">
              {selected.code}
            </span>
            <span className="truncate">{selected.name}</span>
          </span>
        ) : (
          <span className="flex items-center gap-1.5 font-[family-name:var(--font-mono)] text-[13px]">
            {!compactTrigger && (
              <span className="text-[11px] font-medium text-[#737373]">{selected.code}</span>
            )}
            <span className="tabular-nums text-[#171717]">{selected.dialCode}</span>
          </span>
        )}
        <ChevronDown
          aria-hidden="true"
          strokeWidth={1.5}
          className={`h-4 w-4 shrink-0 text-[#737373] transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          className={`absolute left-0 z-50 ${flipUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} overflow-hidden rounded-[8px] border border-[#e5e5e5] bg-white shadow-[0_8px_24px_rgba(0,0,0,0.08)] ${
            mode === 'dial' ? 'w-[280px] max-w-[calc(100vw-3rem)]' : 'w-full sm:min-w-[260px]'
          }`}
        >
          <div className="flex items-center gap-2 border-b border-[#e5e5e5] px-3 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-[#737373]" strokeWidth={1.5} />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              aria-activedescendant={
                activeItem ? `${id}-option-${activeItem.code}` : undefined
              }
              placeholder={mode === 'dial' ? 'Search country or +code' : 'Search country'}
              aria-label={mode === 'dial' ? 'Search country or dial code' : 'Search country'}
              className="w-full bg-transparent text-[13px] text-[#171717] placeholder:text-[#a3a3a3] focus:outline-none"
            />
          </div>

          <ul
            role="listbox"
            className="max-h-52 overflow-y-auto py-1"
          >
            {filtered.length === 0 ? (
              <li className="px-3 py-2.5 text-[13px] text-[#737373]">
                No matching country
              </li>
            ) : (
              filtered.map((item, index) => {
                const isSelected = item.code === selected.code;
                const isActive = index === activeIndex;
                return (
                  <li key={item.code}>
                    <button
                      ref={(el) => {
                        optionRefs.current[index] = el;
                      }}
                      id={`${id}-option-${item.code}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => handlePick(item)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] transition-colors duration-100 cursor-pointer ${
                        isActive
                          ? 'bg-[#ecfccb] font-medium text-[#3f6212]'
                          : isSelected
                          ? 'bg-[#f7fee7] font-medium text-[#3f6212]'
                          : 'text-[#171717] hover:bg-[#f7fee7]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="w-6 shrink-0 font-[family-name:var(--font-mono)] text-[11px] text-[#737373]">
                          {item.code}
                        </span>
                        <span className="truncate">{item.name}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className="font-[family-name:var(--font-mono)] text-[12px] tabular-nums text-[#525252]">
                          {item.dialCode}
                        </span>
                        {isSelected && (
                          <Check className="h-3.5 w-3.5 text-[#171717]" strokeWidth={2} />
                        )}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-1.5 text-[12px] leading-[16px] text-[#dc2626]">
          {error}
        </p>
      )}
    </div>
  );
}
