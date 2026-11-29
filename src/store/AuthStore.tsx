import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { getSupabase, supabaseConfigError } from '@/services/supabase';
import { authService, getAccessState, type AccessState } from '@/services/auth';
import { isSchemaMissing, rpc } from '@/services/db';
import type { Access, AdminProfile, LoginCredentials, RegisterInput, RegisterResult } from '@/types';

/**
 * Authentication state for the whole app.
 *
 * - Restores the persisted Supabase session on load (survives refresh).
 * - Follows sign-in / sign-out / token refresh via onAuthStateChange.
 * - Loads the user's own `admin_profiles` row and derives `status`,
 *   which App.tsx uses to decide which routes are reachable.
 */

export type AuthStatus =
  | 'config_error' // .env.local missing
  | 'initializing' // restoring session
  | 'signed_out'
  | 'loading_profile'
  | 'profile_error'
  | 'password_recovery' // arrived from a password-reset email link
  | AccessState; // granted | no_profile | pending | disabled | unauthorized_role

interface AuthStore {
  status: AuthStatus;
  session: Session | null;
  profile: AdminProfile | null;
  profileError: string | null;
  /** Effective permissions from my_access() (empty until the Phase 1 migration is applied). */
  permissions: ReadonlySet<string>;
  /** True when the database lacks the objects this app version needs. */
  schemaMissing: boolean;
  can: (permission: string) => boolean;
  /** Reload permissions, e.g. after a role change. */
  refreshAccess: () => Promise<void>;
  signIn: (credentials: LoginCredentials) => Promise<void>;
  signUp: (input: RegisterInput) => Promise<RegisterResult>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  /** Clears the password-recovery state after a new password is saved. */
  finishPasswordRecovery: () => void;
}

const AuthContext = createContext<AuthStore | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(!supabaseConfigError);
  const [recovery, setRecovery] = useState(false);

  /** Result of the last profile fetch, tagged with the user it belongs to. */
  const [loaded, setLoaded] = useState<{ userId: string; profile: AdminProfile | null; error: string | null; permissions: string[]; schemaMissing: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Restore + subscribe to the Supabase session.
  useEffect(() => {
    if (supabaseConfigError) return;
    const supabase = getSupabase();
    let mounted = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      setInitializing(false);
    });

    // Keep this callback synchronous — awaiting Supabase calls inside it can deadlock the client.
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (event === 'SIGNED_OUT') setRecovery(false);
      setSession(next);
      setInitializing(false);
    });

    return () => {
      mounted = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const userId = session?.user.id ?? null;

  const loadProfile = useCallback(async (id: string) => {
    try {
      const [profile, access] = await Promise.all([
        authService.getOwnProfile(id),
        rpc<Access | null>('my_access').then(
          (a) => ({ permissions: a?.permissions ?? [], schemaMissing: false }),
          (e) => ({ permissions: [] as string[], schemaMissing: isSchemaMissing(e) }),
        ),
      ]);
      setLoaded({ userId: id, profile, error: null, ...access });
    } catch (e) {
      setLoaded({ userId: id, profile: null, error: e instanceof Error ? e.message : 'Could not load your admin profile.', permissions: [], schemaMissing: false });
    }
  }, []);

  // Load the profile whenever the signed-in user changes (not on token refresh).
  useEffect(() => {
    if (userId) {
      void loadProfile(userId);
    } else {
      setLoaded(null);
    }
  }, [userId, loadProfile]);

  // Re-check role/status when the tab regains focus, so approvals or suspensions apply without a reload.
  useEffect(() => {
    if (!userId) return;
    const onVisible = () => document.visibilityState === 'visible' && void loadProfile(userId);
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [userId, loadProfile]);

  const current = loaded && loaded.userId === userId ? loaded : null;
  const profile = current?.profile ?? null;
  const profileError = current?.error ?? null;
  const permissionList = current?.permissions;
  const permissions = useMemo<ReadonlySet<string>>(() => new Set(permissionList ?? []), [permissionList]);
  const schemaMissing = current?.schemaMissing ?? false;

  const status: AuthStatus = supabaseConfigError
    ? 'config_error'
    : initializing
      ? 'initializing'
      : !session
        ? 'signed_out'
        : recovery
          ? 'password_recovery'
          : !current || refreshing
            ? 'loading_profile'
            : profileError
              ? 'profile_error'
              : getAccessState(profile);

  const value = useMemo<AuthStore>(
    () => ({
      status,
      session,
      profile,
      profileError,
      permissions,
      schemaMissing,
      // Original schema (no my_access()): an active Super Admin keeps full access in the UI, as before the
      // migrations. The database still decides every read and write (existing RLS policies and guard trigger).
      can: (permission) =>
        permissions.has(permission) || (schemaMissing && profile?.role === 'super_admin' && profile?.status === 'active'),
      refreshAccess: async () => {
        if (userId) await loadProfile(userId);
      },
      // The session arrives through onAuthStateChange; `status` then goes loading_profile → access state.
      signIn: (c) => authService.signIn(c),
      signUp: (input) => authService.signUp(input),
      signOut: () => authService.signOut(),
      refreshProfile: async () => {
        if (!userId) return;
        setRefreshing(true);
        await loadProfile(userId);
        setRefreshing(false);
      },
      finishPasswordRecovery: () => setRecovery(false),
    }),
    [status, session, profile, profileError, permissions, schemaMissing, userId, loadProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthStore {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
