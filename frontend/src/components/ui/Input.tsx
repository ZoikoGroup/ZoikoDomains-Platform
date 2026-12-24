import React, { useId } from 'react';
import { DateTimeInput } from '@/components/ui/DateTimeInput';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  /** Visible field label. Omit for inputs in a repeated row where the header labels suffice (pair with aria-label). */
  label?: string;
  labelRight?: React.ReactNode;
  error?: string;
  leftElement?: React.ReactNode;
  rightElement?: React.ReactNode;
}

export function Input({
  label,
  labelRight,
  error,
  leftElement,
  rightElement,
  className = '',
  id,
  ...props
}: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;

  return (
    <div>
      {(label !== undefined || labelRight) && (
        <div className="mb-1 flex items-center justify-between gap-2">
          {label !== undefined ? (
            <label
              htmlFor={inputId}
              className="block text-[13px] font-semibold leading-[18px] text-[#171717]"
            >
              {label}
            </label>
          ) : (
            <span />
          )}
          {labelRight}
        </div>
      )}
      <div className="relative flex items-center">
        {leftElement && (
          <div className="pointer-events-none absolute left-3 flex items-center text-[#737373]">
            {leftElement}
          </div>
        )}
        {(props.type === 'date' || props.type === 'time' || props.type === 'datetime-local') ? (
          <DateTimeInput
            id={inputId}
            type={props.type as 'date' | 'time' | 'datetime-local'}
            value={String(props.value ?? '')}
            onChange={props.onChange}
            required={props.required}
            disabled={props.disabled}
            name={props.name}
            placeholder={props.placeholder}
            className={`h-9 rounded-[6px] border bg-white px-3 text-[13.5px] leading-[20px] text-[#171717] ${error ? 'border-[#dc2626]' : 'border-[#e5e5e5] hover:border-[#d4d4d4] focus:border-[#171717]'} focus:outline-none ${className}`}
          />
        ) : (
          <input
            id={inputId}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            className={`h-9 w-full rounded-[6px] border bg-white px-3 text-[13.5px] leading-[20px] text-[#171717] placeholder:text-[#a3a3a3] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus:outline-none ${
              leftElement ? 'pl-9' : ''
            } ${
              rightElement ? 'pr-10' : ''
            } ${
              error
                ? 'border-[#dc2626] focus:border-[#dc2626] focus:ring-2 focus:ring-[#dc2626]/10'
                : 'border-[#e5e5e5] hover:border-[#d4d4d4] focus:border-[#171717] focus:ring-2 focus:ring-[#171717]/8'
            } ${className}`}
            {...props}
          />
        )}
        {rightElement && (
          <div className="absolute right-2 flex items-center">
            {rightElement}
          </div>
        )}
      </div>
      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-[12px] leading-[16px] text-[#dc2626]">
          {error}
        </p>
      )}
    </div>
  );
}
