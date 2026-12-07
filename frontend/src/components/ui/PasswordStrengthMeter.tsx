import React from 'react';
import { Check } from 'lucide-react';

export function getPasswordAssessment(value: string) {
  const hasLength = value.length >= 8;
  const hasUpper = /[A-Z]/.test(value);
  const hasNumber = /[0-9]/.test(value);
  const hasSpecial = /[^A-Za-z0-9]/.test(value) || value.length >= 12;

  const score =
    (hasLength ? 1 : 0) +
    (hasUpper ? 1 : 0) +
    (hasNumber ? 1 : 0) +
    (hasSpecial ? 1 : 0);

  if (value.length === 0) {
    return { score: 0, label: '', color: 'bg-[#e5e5e5]', textColor: 'text-[#737373]', hasLength, hasUpper, hasNumber, hasSpecial };
  }
  if (score <= 1) {
    return { score: 1, label: 'Weak', color: 'bg-[#dc2626]', textColor: 'text-[#dc2626]', hasLength, hasUpper, hasNumber, hasSpecial };
  }
  if (score === 2) {
    return { score: 2, label: 'Fair', color: 'bg-[#d97706]', textColor: 'text-[#b45309]', hasLength, hasUpper, hasNumber, hasSpecial };
  }
  if (score === 3) {
    return { score: 3, label: 'Good', color: 'bg-[#65a30d]', textColor: 'text-[#4d7c0f]', hasLength, hasUpper, hasNumber, hasSpecial };
  }
  return { score: 4, label: 'Strong', color: 'bg-[#16a34a]', textColor: 'text-[#15803d]', hasLength, hasUpper, hasNumber, hasSpecial };
}

interface PasswordStrengthMeterProps {
  password: string;
}

export function PasswordStrengthMeter({ password }: PasswordStrengthMeterProps) {
  const pwd = getPasswordAssessment(password);

  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="grid flex-1 grid-cols-4 gap-1.5" aria-hidden="true">
          {[1, 2, 3, 4].map((segment) => (
            <div
              key={segment}
              className={`h-1.5 rounded-[2px] transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                pwd.score >= segment ? pwd.color : 'bg-[#e5e5e5]'
              }`}
            />
          ))}
        </div>
        <span className={`w-12 text-right text-[11px] font-medium ${pwd.textColor}`}>
          {pwd.label || 'Strength'}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] leading-[16px]">
        <span className={`inline-flex items-center gap-1 ${pwd.hasLength ? 'text-[#171717]' : 'text-[#737373]'}`}>
          <Check className={`h-3 w-3 ${pwd.hasLength ? 'text-[#16a34a]' : 'text-[#d4d4d4]'}`} strokeWidth={2} />
          8+ chars
        </span>
        <span className={`inline-flex items-center gap-1 ${pwd.hasUpper ? 'text-[#171717]' : 'text-[#737373]'}`}>
          <Check className={`h-3 w-3 ${pwd.hasUpper ? 'text-[#16a34a]' : 'text-[#d4d4d4]'}`} strokeWidth={2} />
          Uppercase
        </span>
        <span className={`inline-flex items-center gap-1 ${pwd.hasNumber ? 'text-[#171717]' : 'text-[#737373]'}`}>
          <Check className={`h-3 w-3 ${pwd.hasNumber ? 'text-[#16a34a]' : 'text-[#d4d4d4]'}`} strokeWidth={2} />
          Number
        </span>
        <span className={`inline-flex items-center gap-1 ${pwd.hasSpecial ? 'text-[#171717]' : 'text-[#737373]'}`}>
          <Check className={`h-3 w-3 ${pwd.hasSpecial ? 'text-[#16a34a]' : 'text-[#d4d4d4]'}`} strokeWidth={2} />
          Symbol
        </span>
      </div>
    </div>
  );
}
