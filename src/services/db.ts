import type { PostgrestError } from '@supabase/supabase-js';
import { getSupabase } from './supabase';

/**
 * Thin helpers over supabase-js. Every write in the app goes through a
 * database function (RPC) that checks permissions server-side; reads use
 * table selects that Row Level Security filters.
 */

/** Error with the Postgres/PostgREST code attached. */
export class DbError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

/** True when the database has not been migrated to the version this app needs. */
export const isSchemaMissing = (e: unknown) =>
  e instanceof DbError && (e.code === 'PGRST202' || e.code === 'PGRST205' || e.code === '42883' || e.code === '42P01');

export const SCHEMA_MISSING_MESSAGE =
  'The database is missing objects this page needs. Apply the Supabase migrations in supabase/migrations (see README), then reload.';

export function toDbError(error: PostgrestError | { message: string; code?: string }): DbError {
  const code = error.code;
  if (code === 'PGRST202' || code === 'PGRST205' || code === '42883' || code === '42P01') return new DbError(SCHEMA_MISSING_MESSAGE, code);
  if (code === '42501') {
    // RLS / permission errors from functions already carry a readable message.
    const msg = /row-level security|permission denied/i.test(error.message)
      ? 'You do not have permission to do this.'
      : error.message;
    return new DbError(msg, code);
  }
  if (code === '23505') return new DbError(error.message.replace(/^duplicate key value violates unique constraint.*/i, 'That already exists.'), code);
  if (code === '23514') return new DbError('That value is not allowed here.', code);
  if (/failed to fetch|network/i.test(error.message)) return new DbError('Cannot reach the server. Check your connection and try again.', code);
  return new DbError(error.message || 'Something went wrong.', code);
}

/** Call a database function and return its result. */
export async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await getSupabase().rpc(fn, args);
  if (error) throw toDbError(error);
  return data as T;
}

/** Unwrap a supabase-js query result. */
export function unwrap<T>(result: { data: T | null; error: PostgrestError | null }): T {
  if (result.error) throw toDbError(result.error);
  return (result.data ?? ([] as unknown)) as T;
}

/** Invoke the admin-users Edge Function and surface its JSON error message. */
export async function invokeAdminUsers<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabase().functions.invoke('admin-users', { body });
  if (!error) return data as T;
  const ctx = (error as { context?: Response }).context;
  if (ctx && typeof ctx.json === 'function') {
    if (ctx.status === 404) {
      throw new DbError('The admin-users server function is not deployed yet. Deploy supabase/functions/admin-users (see README).', 'FN404');
    }
    try {
      const payload = (await ctx.json()) as { error?: string };
      if (payload?.error) throw new DbError(payload.error, String(ctx.status));
    } catch (e) {
      if (e instanceof DbError) throw e;
    }
  }
  throw new DbError(error.message || 'The server function failed.', 'FN');
}

export const errorMessage = (e: unknown, fallback = 'Something went wrong. Please try again.') =>
  e instanceof Error ? e.message : fallback;
