import React from 'react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary';
  fullWidth?: boolean;
  loading?: boolean;
  loadingText?: string;
}

export function Button({
  variant = 'primary',
  fullWidth = false,
  loading = false,
  loadingText = 'Please wait',
  disabled,
  className = '',
  children,
  ...props
}: ButtonProps) {
  const base =
    'inline-flex h-10 items-center justify-center gap-2 rounded-[6px] px-4 text-[14px] font-medium leading-none transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a7c78] disabled:cursor-not-allowed disabled:opacity-55 cursor-pointer';

  const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary:
      'bg-[#0a7c78] text-white hover:bg-[#086662] shadow-[0_1px_2px_rgba(10,124,120,0.18)]',
    secondary:
      'bg-white text-[#171717] border border-[#e5e5e5] hover:bg-[#f4f4f5] hover:border-[#d4d4d4] shadow-[0_1px_2px_rgba(0,0,0,0.03)]',
  };

  return (
    <button
      disabled={disabled || loading}
      className={`${base} ${variants[variant]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...props}
    >
      {loading ? loadingText : children}
    </button>
  );
}
