import type { ReactNode } from 'react';
import { BrandDots, LOGO_SRC } from './Logo';

/** Centered single-card layout used by the loader, setup and account-status screens. */
export function CenteredScreen({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white ring-1 ring-gray-200">
            <img src={LOGO_SRC} alt="DEVCON logo" className="h-9 w-9 object-contain" />
          </span>
          <div>
            <p className="font-semibold text-gray-900">DEVCON Kids</p>
            <p className="flex items-center gap-1.5 text-xs text-gray-500">
              LeadCode Admin <BrandDots />
            </p>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

export function FullScreenLoader({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-gray-50" role="status" aria-live="polite">
      <span className="h-9 w-9 animate-spin rounded-full border-[3px] border-purple-200 border-t-purple-600" aria-hidden />
      <p className="text-sm text-gray-500">{label}</p>
    </div>
  );
}

/** Shown when .env.local is missing — tells the developer exactly what to add. */
export function SetupRequiredScreen({ problem }: { problem: string }) {
  return (
    <CenteredScreen>
      <div className="rounded-2xl bg-white p-6 shadow-card ring-1 ring-gray-200 sm:p-8">
        <h1 className="text-xl font-semibold text-gray-900">Supabase is not configured</h1>
        <p className="mt-2 text-sm text-gray-600">{problem}</p>
        <p className="mt-4 text-sm text-gray-600">
          Create <code className="rounded bg-gray-100 px-1.5 py-0.5 text-xs">.env.local</code> in the project root:
        </p>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-zinc-900 p-3 text-xs leading-relaxed text-zinc-100">
          {'VITE_SUPABASE_URL=https://<project-ref>.supabase.co\nVITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...'}
        </pre>
        <p className="mt-3 text-xs text-gray-500">
          Find both in Supabase → Project Settings → API Keys. Use the <strong>publishable</strong> key only, then restart{' '}
          <code className="rounded bg-gray-100 px-1 py-0.5">npm run dev</code>.
        </p>
      </div>
    </CenteredScreen>
  );
}
