'use client';

import React from 'react';

/**
 * The owner's switch for the contact form on a published website. Kept in its own file so the large
 * builder screen only needs one line to show it.
 */
export function ContactFormToggle({
  enabled,
  onChange,
  disabled,
}: {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="rounded-lg border border-neutral-200 p-3 text-xs dark:border-neutral-700">
      <label className="flex cursor-pointer items-start gap-2 text-neutral-900 dark:text-neutral-100">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={enabled}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="font-medium">Show a contact form on my website</span>
      </label>
      <p className="mt-1.5 text-neutral-600 dark:text-neutral-400">
        Visitors can write to you from the page. Their name, email and message are sent to the email address of your
        Zoiko account, and your email address is not shown to them. The form works after you publish. We send each
        message on by email and do not keep a copy, except briefly if sending has to be retried.
      </p>
    </div>
  );
}
