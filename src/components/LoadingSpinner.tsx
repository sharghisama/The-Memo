import React from 'react';

export interface LoadingSpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  label?: string;
  description?: string;
  inline?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'w-4 h-4 border-2',
  md: 'w-7 h-7 border-[2.5px]',
  lg: 'w-10 h-10 border-[3px]',
};

export const LoadingSpinner: React.FC<LoadingSpinnerProps> = ({
  size = 'md',
  label,
  description,
  inline = false,
  className = '',
}) => {
  const spinnerRing = (
    <span
      aria-hidden="true"
      className={`inline-block rounded-full border-slate-200 border-t-blue-700 animate-spin shrink-0 ${SIZE_CLASSES[size]}`}
    />
  );

  if (inline) {
    return (
      <span
        role="status"
        aria-live="polite"
        aria-busy="true"
        className={`inline-flex items-center gap-2 font-vazirmatn ${className}`}
      >
        {spinnerRing}
        {label && <span className="text-xs font-medium">{label}</span>}
      </span>
    );
  }

  return (
    <div
      dir="rtl"
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={`flex flex-col items-center justify-center text-center gap-3 font-vazirmatn ${className}`}
    >
      {spinnerRing}
      {(label || description) && (
        <div className="space-y-1.5 max-w-sm">
          {label && <p className="text-sm font-bold text-slate-900">{label}</p>}
          {description && (
            <p className="text-xs text-slate-600 leading-relaxed">{description}</p>
          )}
        </div>
      )}
    </div>
  );
};
