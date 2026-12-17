'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useFlipUp } from './useFlipUp';
import { Loader } from '@/components/ui/Loader';

export interface SelectOption {
  value: string;
  label: string;
  code?: string;
}

interface SearchableSelectProps {
  label: string;
  value: string;
  options: SelectOption[];
  onSelect: (option: SelectOption) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  loading?: boolean;
  disabled?: boolean;
  allowCustom?: boolean;
  error?: string;
}

const MAX_VISIBLE_OPTIONS = 150;

export function SearchableSelect({
  label,
  value,
  options,
  onSelect,
  placeholder = 'Select',
  searchPlaceholder = 'Search...',
  loading = false,
  disabled = false,
  allowCustom = true,
  error,
}: SearchableSelectProps) {
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [open, setOpen] = useState(false);
  const flipUp = useFlipUp(rootRef, open, 320);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.code && opt.code.toLowerCase().includes(q)),
    );
  }, [options, query]);

  const visibleOptions = useMemo(() => {
    const sliced = filtered.slice(0, MAX_VISIBLE_OPTIONS);
    const trimmed = query.trim();
    if (
      allowCustom &&
      trimmed.length > 0 &&
      !options.some((o) => o.label.toLowerCase() === trimmed.toLowerCase())
    ) {
      return [...sliced, { value: trimmed, label: trimmed, code: undefined }];
    }
    return sliced;
  }, [filtered, query, allowCustom, options]);

  const activeItem = activeIndex >= 0 ? visibleOptions[activeIndex] : undefined;

  useEffect(() => {
    if (!open) return;
    const selectedIdx = visibleOptions.findIndex(
      (o) => o.label.toLowerCase() === value.toLowerCase() || o.value === value,
    );
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : visibleOptions.length > 0 ? 0 : -1);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(visibleOptions.length > 0 ? 0 : -1);
  }, [query, options.length]);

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

  function handlePick(item: SelectOption) {
    onSelect(item);
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (visibleOptions.length === 0) return;
      setActiveIndex((prev) => (prev + 1) % visibleOptions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (visibleOptions.length === 0) return;
      setActiveIndex((prev) => (prev <= 0 ? visibleOptions.length - 1 : prev - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      if (visibleOptions.length > 0) setActiveIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      if (visibleOptions.length > 0) setActiveIndex(visibleOptions.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeItem) {
        handlePick(activeItem);
      }
    }
  }

  const trimmedQuery = query.trim();

  return (
    <div ref={rootRef} className="relative">
      <label
        htmlFor={id}
        className="mb-1 block text-[13px] font-medium leading-[18px] text-[#171717]"
      >
        {label}
      </label>

      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex h-9 w-full items-center justify-between gap-2 rounded-[6px] border bg-white px-3 text-left text-[13.5px] leading-[20px] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus:outline-none ${
          disabled
            ? 'cursor-not-allowed bg-[#fafafa] text-[#a3a3a3] border-[#e5e5e5]'
            : 'cursor-pointer text-[#171717] dark:text-[#f3f4f1]'
        } ${
          error
            ? 'border-[#dc2626] focus:border-[#dc2626]'
            : open
              ? 'border-[#171717] ring-2 ring-[#171717]/8 dark:border-[#a3e635] dark:ring-[#a3e635]/20'
              : 'border-[#e5e5e5] hover:border-[#d4d4d4] dark:border-[#343a2e] dark:hover:border-[#4b5340]'
        }`}
      >
        <span className={`min-w-0 truncate ${value ? 'text-[#171717]' : 'text-[#a3a3a3]'}`}>
          {loading ? 'Loading...' : value || placeholder}
        </span>
        <ChevronDown
          aria-hidden="true"
          strokeWidth={1.5}
          className={`h-4 w-4 shrink-0 text-[#737373] transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className={`absolute left-0 z-50 ${flipUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} w-full min-w-[220px] overflow-hidden rounded-[8px] border border-[#e5e5e5] bg-white shadow-[0_8px_24px_rgba(0,0,0,0.08)] dark:border-[#343a2e] dark:bg-[#1e2219] dark:shadow-[0_12px_32px_rgba(0,0,0,0.55)]`}>
          <div className="flex items-center gap-2 border-b border-[#e5e5e5] px-3 py-2 dark:border-[#343a2e]">
            <Search className="h-3.5 w-3.5 shrink-0 text-[#737373]" strokeWidth={1.5} />
            <input
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              aria-activedescendant={
                activeItem ? `${id}-option-${activeItem.value}` : undefined
              }
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="zoiko-inner-search w-full bg-transparent text-[13px] text-[#171717] placeholder:text-[#a3a3a3] focus:outline-none dark:text-[#f3f4f1]"
            />
          </div>

          <ul role="listbox" className="max-h-52 overflow-y-auto py-1">
            {loading ? (
              <li className="py-2">
                <Loader size="sm" />
              </li>
            ) : visibleOptions.length === 0 ? (
              <li className="px-3 py-2.5 text-[13px] text-[#737373]">
                {options.length === 0
                  ? 'No listed options — type a name above'
                  : 'No matches found'}
              </li>
            ) : (
              visibleOptions.map((item, index) => {
                const isSelected =
                  item.label.toLowerCase() === value.toLowerCase() || item.value === value;
                const isActive = index === activeIndex;
                const isCustomEntry =
                  allowCustom &&
                  trimmedQuery.length > 0 &&
                  index === visibleOptions.length - 1 &&
                  item.label === trimmedQuery &&
                  !options.some((o) => o.label.toLowerCase() === trimmedQuery.toLowerCase());

                return (
                  <li key={`${item.value}-${index}`}>
                    <button
                      ref={(el) => {
                        optionRefs.current[index] = el;
                      }}
                      id={`${id}-option-${item.value}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => handlePick(item)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[13px] transition-colors duration-100 cursor-pointer ${
                        isActive
                          ? 'bg-[#ecfccb] font-medium text-[#3f6212] dark:bg-[#D8EC36]/20 dark:text-[#D8EC36]'
                          : isSelected
                          ? 'bg-[#f7fee7] font-medium text-[#3f6212] dark:bg-[#D8EC36]/10 dark:text-[#D8EC36]'
                          : 'text-[#171717] hover:bg-[#f7fee7] dark:text-[#f3f4f1] dark:hover:bg-[#D8EC36]/10'
                      }`}
                    >
                      <span className="min-w-0 truncate">
                        {isCustomEntry ? `Use "${item.label}"` : item.label}
                      </span>
                      {isSelected && !isCustomEntry && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[#4d7c0f] dark:text-[#D8EC36]" strokeWidth={2} />
                      )}
                    </button>
                  </li>
                );
              })
            )}
            {filtered.length > MAX_VISIBLE_OPTIONS && (
              <li className="border-t border-[#f4f4f5] px-3 py-1.5 text-[11px] text-[#737373]">
                Showing first {MAX_VISIBLE_OPTIONS} of {filtered.length} — keep typing to narrow
              </li>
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
