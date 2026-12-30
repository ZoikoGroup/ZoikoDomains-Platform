import React from 'react';
import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';

/**
 * Consistent empty and error placeholders for data surfaces. Use alongside the skeleton loaders so
 * every list renders the same four ways: loading (skeleton) -> error (ErrorState + retry) ->
 * empty (EmptyState) -> data. Keeps copy, spacing and icons uniform across the app.
 */

export function EmptyState({
  title,
  message,
  icon,
  action,
  className = '',
}: {
  title: string;
  message?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col items-center justify-center px-6 py-10 text-center ${className}`}>
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#f5f5f5] text-[#a3a3a3] dark:bg-neutral-800 dark:text-neutral-500">
        {icon ?? <Inbox className="h-5 w-5" />}
      </div>
      <p className="text-[14px] font-medium text-[#171717] dark:text-neutral-100">{title}</p>
      {message && <p className="mt-1 max-w-sm text-[13px] text-[#737373] dark:text-neutral-400">{message}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
  retrying = false,
  className = '',
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={`flex flex-col items-center justify-center px-6 py-10 text-center ${className}`}
    >
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#fef2f2] text-[#dc2626] dark:bg-red-950/40 dark:text-red-400">
        <AlertCircle className="h-5 w-5" />
      </div>
      <p className="text-[14px] font-medium text-[#171717] dark:text-neutral-100">{title}</p>
      {message && <p className="mt-1 max-w-sm text-[13px] text-[#737373] dark:text-neutral-400">{message}</p>}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-[#e5e5e5] px-4 py-1.5 text-[13px] font-medium text-[#171717] transition hover:bg-[#fafafa] disabled:opacity-60 dark:border-neutral-700 dark:text-neutral-100 dark:hover:bg-neutral-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
          {retrying ? 'Retrying…' : 'Try again'}
        </button>
      )}
    </div>
  );
}
