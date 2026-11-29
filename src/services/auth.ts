import type { AuthError } from '@supabase/supabase-js';
import { getSupabase } from './supabase';
import type { AdminProfile, LoginCredentials, RegisterInput, RegisterResult } from '@/types';

/**
 * Supabase Auth + own-profile access. Profile rows are created by the
 * database trigger on auth.users — this file never inserts into admin_profiles.
 */

const PROFILE_COLUMNS = 'id, full_name, email, role, status, created_at';

/** Roles allowed into the dashboard (when status is `active`). `pending` is not. */
export const DASHBOARD_ROLES: readonly string[] = [
  'super_admin',
  'chapter_head',
  'operations',
  'finance',
  'curriculum_evaluator',
  'lead_learner',
];

export type AccessState = 'granted' | 'no_profile' | 'pending' | 'disabled' | 'unauthorized_role';

/** Decide whether a profile may use the dashboard. */
export function getAccessState(profile: AdminProfile | null): AccessState {
  if (!profile) return 'no_profile';
  if (profile.status === 'disabled') return 'disabled';
  if (profile.status === 'pending' || profile.role === 'pending') return 'pending';
  if (profile.status !== 'active') return 'disabled'; // unknown status: fail closed
  if (!DASHBOARD_ROLES.includes(profile.role)) return 'unauthorized_role';
  return 'granted';
}

export const isActiveSuperAdmin = (p: AdminProfile | null) => p?.role === 'super_admin' && p.status === 'active';

/** Map Supabase errors to messages fit for the login page. */
function friendly(error: AuthError | Error): Error {
  const code = 'code' in error ? error.code : undefined;
  const msg = error.message;
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return new Error('Incorrect email or password.');
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(msg)) {
    return Object.assign(new Error('Please confirm your email address first. Check your inbox for the confirmation link.'), { code: 'email_not_confirmed' });
  }
  if (code === 'user_already_exists' || /already registered/i.test(msg)) return new Error('An account with this email already exists. Try logging in instead.');
  if (code === 'weak_password') return new Error(msg || 'Password is too weak.');
  if (code === 'over_email_send_rate_limit' || /rate limit/i.test(msg)) return new Error('Too many attempts. Please wait a few minutes and try again.');
  if (code === 'signup_disabled') return new Error('New registrations are currently disabled.');
  if (/failed to fetch|network/i.test(msg)) return new Error('Cannot reach the server. Check your connection and try again.');
  return new Error(msg || 'Something went wrong. Please try again.');
}

/** Where email-confirmation links send the user back to. Must be allowed in Supabase → Auth → URL Configuration. */
const redirectUrl = () => `${window.location.origin}/login`;

export const authService = {
  async signIn({ email, password }: LoginCredentials): Promise<void> {
    const { error } = await getSupabase().auth.signInWithPassword({ email, password });
    if (error) throw friendly(error);
  },

  async signUp({ name, email, password }: RegisterInput): Promise<RegisterResult> {
    const { data, error } = await getSupabase().auth.signUp({
      email,
      password,
      options: {
        data: { full_name: name }, // read by the admin_profiles trigger
        emailRedirectTo: redirectUrl(),
      },
    });
    if (error) throw friendly(error);
    // With email confirmation on, an existing email returns a user with no identities instead of an error.
    if (data.user && data.user.identities?.length === 0) {
      throw new Error('An account with this email already exists. Try logging in instead.');
    }
    return { needsEmailConfirmation: !data.session };
  },

  /** Sends a Supabase password-reset email. The link opens the app's "set new password" screen. */
  async requestPasswordReset(email: string): Promise<void> {
    const { error } = await getSupabase().auth.resetPasswordForEmail(email, { redirectTo: redirectUrl() });
    if (error) throw friendly(error);
  },

  async resendConfirmation(email: string): Promise<void> {
    const { error } = await getSupabase().auth.resend({ type: 'signup', email, options: { emailRedirectTo: redirectUrl() } });
    if (error) throw friendly(error);
  },

  async signOut(): Promise<void> {
    const { error } = await getSupabase().auth.signOut();
    if (error) throw friendly(error);
  },

  /** The signed-in user's own profile, or null if the trigger has not created one. */
  async getOwnProfile(userId: string): Promise<AdminProfile | null> {
    const { data, error } = await getSupabase().from('admin_profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle();
    if (error) throw new Error(`Could not load your admin profile: ${error.message}`);
    return data as AdminProfile | null;
  },
};

export { PROFILE_COLUMNS };
