'use client';

import { Download, Search, X } from 'lucide-react';

export function SearchBox({
  value,
  onChange,
  placeholder = 'Search…',
  className = '',
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#a3a3a3]" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-9 w-full rounded-[8px] border border-[#e5e5e5] bg-white pl-9 pr-9 text-[13px] text-[#171717] outline-none transition focus:border-[#84cc16] focus:ring-2 focus:ring-[#d8ec36]/40"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#a3a3a3] hover:text-[#525252]"
        >
          <X className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}

export function ExportButton({
  onClick,
  disabled,
  label = 'Export CSV',
}: {
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[8px] border border-[#e5e5e5] bg-white px-3.5 text-[13px] font-medium text-[#171717] transition hover:bg-[#f4f4f5] disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Download className="h-3.5 w-3.5" strokeWidth={2} />
      {label}
    </button>
  );
}
