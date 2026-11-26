import type { ReactNode } from 'react';
import type { Option, Tone } from '@/types';
import { cn, findOption, PLACEHOLDER } from '@/utils';

const toneClasses: Record<Tone, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  amber: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  orange: 'bg-orange-50 text-orange-700 ring-orange-600/25',
  gray: 'bg-gray-100 text-gray-600 ring-gray-500/20',
  purple: 'bg-brand-50 text-brand-700 ring-brand-600/20',
  blue: 'bg-sky-50 text-sky-700 ring-sky-600/20',
};

const dotClasses: Record<Tone, string> = {
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
  orange: 'bg-orange-500',
  gray: 'bg-gray-400',
  purple: 'bg-brand-500',
  blue: 'bg-sky-500',
};

interface BadgeProps {
  children: ReactNode;
  tone?: Tone;
  dot?: boolean;
  className?: string;
}

export function Badge({ children, tone = 'gray', dot = false, className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset',
        toneClasses[tone],
        className,
      )}
    >
      {dot && <span className={cn('h-1.5 w-1.5 rounded-full', dotClasses[tone])} aria-hidden />}
      {children}
    </span>
  );
}

/**
 * Renders a status value using the option list from the API
 * (label + tone come from the backend). Unknown values fall back to gray.
 */
export function StatusBadge({ value, options, className }: { value?: string; options: Option[]; className?: string }) {
  if (!value) return <span className="text-gray-400">{PLACEHOLDER}</span>;
  const opt = findOption(options, value);
  return (
    <Badge tone={opt?.tone ?? 'gray'} dot className={className}>
      {opt?.label ?? value}
    </Badge>
  );
}

/** Select classes tinted to match a tone (used for inline status dropdowns). */
export const selectToneClasses: Record<Tone, string> = {
  green: '[&_select]:border-emerald-300 [&_select]:bg-emerald-50 [&_select]:text-emerald-800',
  amber: '[&_select]:border-amber-300 [&_select]:bg-amber-50 [&_select]:text-amber-800',
  orange: '[&_select]:border-orange-300 [&_select]:bg-orange-50 [&_select]:text-orange-800',
  gray: '[&_select]:bg-gray-50 [&_select]:text-gray-700',
  purple: '[&_select]:border-brand-300 [&_select]:bg-brand-50 [&_select]:text-brand-800',
  blue: '[&_select]:border-sky-300 [&_select]:bg-sky-50 [&_select]:text-sky-800',
};
