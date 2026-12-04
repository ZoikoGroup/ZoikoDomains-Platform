import React from 'react';
import { BrandMark } from '@/components/ui/BrandMark';

interface AuthCardProps {
  maxWidthClass?: string;
  children: React.ReactNode;
}

/**
 * Shared centered auth card with top-centered BrandMark and hairline divider.
 */
export function AuthCard({ maxWidthClass = 'max-w-[404px]', children }: AuthCardProps) {
  return (
    <div
      className={`w-full ${maxWidthClass} rounded-[10px] border border-[#e5e5e5] bg-white px-7 py-6 shadow-[0_1px_3px_rgba(0,0,0,0.04),0_12px_32px_rgba(0,0,0,0.04)] transition-[max-width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]`}
    >
      <div className="mb-4 flex justify-center border-b border-[#eeeeee] pb-3.5">
        <BrandMark size="md" />
      </div>
      {children}
    </div>
  );
}
