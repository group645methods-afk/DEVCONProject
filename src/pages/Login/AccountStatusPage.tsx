import { useState } from 'react';
import { AlertTriangle, Ban, Clock, LogOut, RefreshCw, ShieldAlert, type LucideIcon } from 'lucide-react';
import { CenteredScreen } from '@/components/layout/AuthScreens';
import { useAuth, type AuthStatus } from '@/store/AuthStore';
import { cn, humanize } from '@/utils';

/** Signed in with Supabase, but the admin profile does not allow dashboard access. */

const COPY: Partial<Record<AuthStatus, { icon: LucideIcon; tone: string; title: string; body: string }>> = {
  pending: {
    icon: Clock,
    tone: 'bg-amber-50 text-amber-600 ring-amber-100',
    title: 'Awaiting approval',
    body: 'Your account was created and is waiting for a Super Admin to approve it and assign your role. You can check again once you have been approved.',
  },
  disabled: {
    icon: Ban,
    tone: 'bg-gray-100 text-gray-600 ring-gray-200',
    title: 'Account disabled',
    body: 'This account has been disabled and cannot access the dashboard. Contact a Super Admin if you think this is a mistake.',
  },
  unauthorized_role: {
    icon: ShieldAlert,
    tone: 'bg-red-50 text-red-600 ring-red-100',
    title: 'No dashboard access',
    body: 'Your account role does not have access to the LeadCode Admin dashboard. Contact a Super Admin.',
  },
  no_profile: {
    icon: AlertTriangle,
    tone: 'bg-orange-50 text-orange-600 ring-orange-100',
    title: 'Admin profile not found',
    body: 'You are signed in, but no admin profile exists for this account yet. Try again in a moment, or contact a Super Admin.',
  },
  profile_error: {
    icon: AlertTriangle,
    tone: 'bg-red-50 text-red-600 ring-red-100',
    title: 'Could not verify your account',
    body: 'Something went wrong while loading your admin profile.',
  },
};

export default function AccountStatusPage() {
  const { status, profile, profileError, session, refreshProfile, signOut } = useAuth();
  const [busy, setBusy] = useState<'check' | 'logout' | null>(null);
  const copy = COPY[status] ?? COPY.no_profile!;
  const Icon = copy.icon;

  const run = async (kind: 'check' | 'logout', fn: () => Promise<void>) => {
    setBusy(kind);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  return (
    <CenteredScreen>
      <div className="fade-in rounded-2xl bg-white p-6 text-center shadow-card ring-1 ring-gray-200 sm:p-8">
        <span className={cn('mx-auto flex h-14 w-14 items-center justify-center rounded-full ring-4', copy.tone)}>
          <Icon className="h-7 w-7" aria-hidden />
        </span>
        <h1 className="mt-5 text-xl font-semibold text-gray-900">{copy.title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-gray-500">{copy.body}</p>
        {status === 'profile_error' && profileError && <p className="mt-2 text-xs text-red-600">{profileError}</p>}

        <dl className="mt-6 divide-y divide-gray-100 rounded-xl border border-gray-200 text-left text-sm">
          {[
            ['Email', profile?.email ?? session?.user.email ?? '—'],
            ['Role', humanize(profile?.role)],
            ['Status', humanize(profile?.status)],
          ].map(([k, v]) => (
            <div key={k} className="flex items-center justify-between gap-4 px-4 py-2.5">
              <dt className="text-gray-500">{k}</dt>
              <dd className="truncate font-medium text-gray-900">{v}</dd>
            </div>
          ))}
        </dl>

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-center">
          <button
            type="button"
            onClick={() => run('logout', signOut)}
            disabled={busy !== null}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-200 px-5 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-60"
          >
            <LogOut className="h-4 w-4" /> Log out
          </button>
          {status !== 'disabled' && (
            <button
              type="button"
              onClick={() => run('check', refreshProfile)}
              disabled={busy !== null}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-purple-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-purple-700 disabled:bg-purple-400"
            >
              <RefreshCw className={cn('h-4 w-4', busy === 'check' && 'animate-spin')} /> Check again
            </button>
          )}
        </div>
      </div>
    </CenteredScreen>
  );
}
