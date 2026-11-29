import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Single shared Supabase client.
 *
 * Uses only the PUBLISHABLE (anon) key, which is safe in the browser: every
 * table access is governed by Row Level Security. Never put a secret /
 * service_role key in VITE_* variables — Vite ships them to the browser.
 */

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

/** Project URL and publishable key (both public by design; used for the public Auth settings endpoint). */
export const supabaseUrl: string | null = url ?? null;
export const supabasePublishableKey: string | null = publishableKey ?? null;

/** Non-null when .env.local is missing or incomplete; the app shows a setup screen instead of crashing. */
export const supabaseConfigError: string | null = !url
  ? 'VITE_SUPABASE_URL is not set.'
  : !publishableKey
    ? 'VITE_SUPABASE_PUBLISHABLE_KEY is not set.'
    : /your[_-]project|your[_-]key|<project-ref>/i.test(url + publishableKey)
      ? '.env.local still contains placeholder values. Paste your real Project URL and publishable key.'
      : publishableKey.startsWith('sb_secret_')
      ? 'VITE_SUPABASE_PUBLISHABLE_KEY contains a SECRET key. Use the publishable key — secret keys must never be used in the browser.'
      : null;

/**
 * Error from an auth email link (e.g. expired confirmation), read once at startup.
 * Supabase puts it in the hash (#error_description=…) or query string.
 */
export const initialAuthUrlError: string | null = (() => {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.hash.slice(1) || window.location.search);
  const description = params.get('error_description');
  if (!params.get('error') && !description) return null;
  const code = params.get('error_code');
  // Remove the error from the address bar so a refresh doesn't show it again.
  window.history.replaceState(null, '', window.location.pathname);
  if (code === 'otp_expired') return 'That email link is invalid or has expired. Log in to request a new confirmation email.';
  return description ? description.replace(/\+/g, ' ') : 'The email link could not be used. Please try again.';
})();

const client: SupabaseClient | null = supabaseConfigError
  ? null
  : createClient(url!, publishableKey!, {
      auth: {
        persistSession: true, // keep the session in localStorage across reloads
        autoRefreshToken: true,
        detectSessionInUrl: true, // pick up the session from email-confirmation links
      },
    });

/** Returns the client, or throws a readable error when Supabase is not configured. */
export function getSupabase(): SupabaseClient {
  if (!client) throw new Error(`Supabase is not configured: ${supabaseConfigError}`);
  return client;
}
