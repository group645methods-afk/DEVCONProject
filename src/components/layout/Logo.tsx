import { cn } from '@/utils';

/** Logo image served from /public. */
export const LOGO_SRC = '/DEVCON.png';

/** DEVCON Kids brand colours. */
export const BRAND_DOTS = ['bg-orange-500', 'bg-purple-600', 'bg-lime-500'] as const;

export function BrandDots({ className, size = 'sm' }: { className?: string; size?: 'sm' | 'md' }) {
  return (
    <span className={cn('inline-flex items-center gap-1', className)} aria-hidden>
      {BRAND_DOTS.map((c) => (
        <span key={c} className={cn('rounded-full', c, size === 'sm' ? 'h-1.5 w-1.5' : 'h-2.5 w-2.5')} />
      ))}
    </span>
  );
}

/**
 * DEVCON Kids logo lockup.
 * `dark` is for dark backgrounds (sidebar); `light` for white backgrounds.
 * The logo image sits on a white tile so its dark lettering stays legible on dark surfaces.
 */
export function Logo({ variant = 'light' }: { variant?: 'light' | 'dark' }) {
  const dark = variant === 'dark';
  return (
    <div className="flex items-center gap-3">
      <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white', !dark && 'ring-1 ring-gray-200')}>
        <img src={LOGO_SRC} alt="DEVCON logo" className="h-8 w-8 object-contain" />
      </span>
      <div className="leading-tight">
        <p className={cn('text-[15px] font-semibold', dark ? 'text-white' : 'text-gray-900')}>DEVCON Kids</p>
        <p className={cn('mt-0.5 flex items-center gap-1.5 text-xs', dark ? 'text-zinc-400' : 'text-gray-500')}>
          LeadCode Admin <BrandDots />
        </p>
      </div>
    </div>
  );
}
