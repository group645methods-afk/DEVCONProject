// =============================================================================
// Edge Function entry point: admin-users   (STATUS: FOR REVIEW, revision 3 — not deployed)
//
// Wires handler.ts to the real Supabase clients. All logic and security notes are
// in handler.ts.
//
// Secrets: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected by Supabase into
// every Edge Function. The service-role key never leaves this function and is never
// sent to the browser.
// =============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2.109.0';
import { createAdminUsersHandler, json } from './handler.ts';

/** Supabase Auth has no "forever" ban; ~100 years. */
const BAN_FOREVER = '876000h';

const url = Deno.env.get('SUPABASE_URL');
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

const admin = url && serviceKey
  ? createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

const handler = admin
  ? createAdminUsersHandler({
      async verifyCaller(accessToken) {
        const { data, error } = await admin.auth.getUser(accessToken);
        return error || !data.user ? null : data.user.id;
      },
      async rpc(fn, args) {
        const { data, error } = await admin.rpc(fn, args);
        return { data, error: error ? { code: error.code, message: error.message } : null };
      },
      async setAuthBlocked(userId, blocked) {
        const { error } = await admin.auth.admin.updateUserById(userId, { ban_duration: blocked ? BAN_FOREVER : 'none' });
        return { error: error ? { message: error.message } : null };
      },
      async inviteUser(email, fullName, redirectTo) {
        const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { data: { full_name: fullName }, redirectTo });
        return { userId: data?.user?.id ?? null, error: error ? { message: error.message } : null };
      },
    })
  : null;

Deno.serve((req: Request) => (handler ? handler(req) : Promise.resolve(json(500, { error: 'Function is not configured' }))));
