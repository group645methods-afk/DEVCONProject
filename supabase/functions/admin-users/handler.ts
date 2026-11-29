// =============================================================================
// admin-users request handler (STATUS: FOR REVIEW, revision 3 — not deployed)
//
// All logic lives here, with its side effects injected, so it can be tested
// offline (supabase/tests/local). index.ts wires it to the real Supabase clients.
//
// Actions:
//   invite     { action, email, full_name, redirect_to? }   requires users.invite
//   suspend    { action, user_id, reason }                  requires users.manage_status
//   unsuspend  { action, user_id, reason? }                 requires users.manage_status
//
// Authorization:
//   * The caller is identified ONLY from the verified access token. Any actor id in
//     the request body is ignored.
//   * Permission is checked in Postgres by service-role-only functions
//     (has_permission_for, service_suspension_change). Browsers cannot call them.
//
// Suspension sequence (Auth and the database have no shared transaction):
//   1. validate in DB (no change)            → error: stop, nothing changed
//   2. audit  account.<action>_started       → error: stop, nothing changed
//   3. Auth block / unblock                  → error: audit account.<action>_failed, stop
//   4. apply in DB (re-checked under a lock) → success: DB trigger audits account.suspended / account.unsuspended
//   5. DB failed → undo the Auth step        → success: audit account.<action>_rolled_back
//   6. undo failed                           → leave/try to leave the account BLOCKED in Auth,
//                                              audit account.suspension_state_inconsistent
//   A "_started" row without a matching completion, rollback or inconsistency row means
//   the function was interrupted; admin_list_suspension_mismatches() shows the state.
// =============================================================================

export interface DbError {
  code?: string;
  message: string;
}

export interface AdminUsersDeps {
  /** Verify an access token with Supabase Auth; return the user id or null. */
  verifyCaller(accessToken: string): Promise<string | null>;
  /** Call a Postgres function with the service role. */
  rpc(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: DbError | null }>;
  /** Block (ban) or unblock a user in Supabase Auth. */
  setAuthBlocked(userId: string, blocked: boolean): Promise<{ error: { message: string } | null }>;
  /** Send a Supabase Auth invitation. */
  inviteUser(email: string, fullName: string, redirectTo?: string): Promise<{ userId: string | null; error: { message: string } | null }>;
}

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const json = (status: number, body: Record<string, unknown>): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

/** Postgres error codes raised by the functions → HTTP status. */
const httpStatusFor = (code?: string): number =>
  code === '42501' ? 403 : code === 'P0002' ? 404 : code === '28000' ? 401 : 400;

export function createAdminUsersHandler(deps: AdminUsersDeps): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
    if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });

    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) return json(401, { error: 'Missing session' });

    // The ONLY source of the actor's identity.
    const callerId = await deps.verifyCaller(authHeader.slice('Bearer '.length));
    if (!callerId) return json(401, { error: 'Invalid or expired session' });

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await req.json();
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object');
      body = parsed as Record<string, unknown>;
    } catch {
      return json(400, { error: 'Request body must be a JSON object' });
    }

    const audit = (action: string, entityId: string | null, summary: string, reason: string | null, metadata: Record<string, unknown> = {}) =>
      deps.rpc('write_audit_log', {
        p_action: action,
        p_entity_type: 'admin_profile',
        p_entity_id: entityId,
        p_summary: summary,
        p_reason: reason,
        p_metadata: metadata,
        p_actor_id: callerId,
      });

    switch (body.action) {
      // -------------------------------------------------------------- invite
      case 'invite': {
        const email = String(body.email ?? '').trim().toLowerCase();
        const fullName = String(body.full_name ?? '').trim();
        if (!EMAIL_RE.test(email) || email.length > 254) return json(400, { error: 'Enter a valid email address.' });
        if (fullName.length < 1 || fullName.length > 120) return json(400, { error: 'Full name must be 1–120 characters.' });

        const perm = await deps.rpc('has_permission_for', { p_user_id: callerId, p_permission: 'users.invite' });
        if (perm.error) return json(500, { error: perm.error.message });
        if (perm.data !== true) return json(403, { error: 'You do not have permission to invite accounts.' });

        // Supabase validates redirect_to against Auth → URL Configuration → Redirect URLs.
        const redirectTo = typeof body.redirect_to === 'string' ? body.redirect_to : undefined;
        const invited = await deps.inviteUser(email, fullName, redirectTo);
        if (invited.error || !invited.userId) return json(400, { error: invited.error?.message ?? 'Invitation failed' });

        // The signup trigger created a pending profile. Approval still happens in the
        // dashboard, after the invitee accepts (which confirms their email).
        await audit('account.invited', invited.userId, 'Invitation sent', null);
        return json(200, { user_id: invited.userId });
      }

      // -------------------------------------------------- suspend / unsuspend
      case 'suspend':
      case 'unsuspend': {
        const action = body.action;
        const suspend = action === 'suspend';
        const userId = String(body.user_id ?? '');
        const reason = typeof body.reason === 'string' ? body.reason.trim() || null : null;
        if (!UUID_RE.test(userId)) return json(400, { error: 'Invalid user_id' });

        const change = (validateOnly: boolean) =>
          deps.rpc('service_suspension_change', {
            p_actor_id: callerId,
            p_user_id: userId,
            p_action: action,
            p_reason: reason,
            p_validate_only: validateOnly,
          });

        // 1. Validate: permission, not self, current state, reason. Changes nothing.
        const validation = await change(true);
        if (validation.error) return json(httpStatusFor(validation.error.code), { error: validation.error.message });

        // 2. Record the attempt before touching anything. No audit trail → no action.
        const started = await audit(`account.${action}_started`, userId,
          suspend ? 'Suspension started' : 'Suspension lift started', reason);
        if (started.error) {
          return json(500, { error: `Could not write the audit log (${started.error.message}). Nothing was changed.` });
        }

        // 3. Auth step.
        const authStep = await deps.setAuthBlocked(userId, suspend);
        if (authStep.error) {
          await audit(`account.${action}_failed`, userId, 'Supabase Auth update failed; nothing was changed', reason,
            { error: authStep.error.message });
          return json(502, {
            error: `Could not ${suspend ? 'block' : 'unblock'} the account in Supabase Auth: ${authStep.error.message}. Nothing was changed.`,
          });
        }

        // 4. Apply in the database (re-checked under a row lock). The DB trigger writes
        //    account.suspended / account.unsuspended.
        const applied = await change(false);
        if (!applied.error) return json(200, { ok: true, profile: applied.data });

        // 5. Compensate: undo the Auth step.
        const undo = await deps.setAuthBlocked(userId, !suspend);
        if (!undo.error) {
          await audit(`account.${action}_rolled_back`, userId,
            'Database update failed; the Supabase Auth change was undone', reason, { db_error: applied.error.message });
          return json(httpStatusFor(applied.error.code), { error: `${applied.error.message}. Nothing was changed.` });
        }

        // 6. Compensation failed. Prefer the restrictive state: blocked in Auth.
        //    (suspend: the account is already blocked; unsuspend: retry the re-block once.)
        let leftBlocked = suspend;
        if (!suspend) leftBlocked = !(await deps.setAuthBlocked(userId, true)).error;
        await audit('account.suspension_state_inconsistent', userId,
          leftBlocked
            ? 'Database update failed and the Auth change could not be undone; account left blocked in Auth'
            : 'Database update failed and the account could not be re-blocked in Auth; it can sign in but has no access (status is not active)',
          reason, { attempted: action, db_error: applied.error.message, auth_error: undo.error.message, left_blocked_in_auth: leftBlocked });
        return json(500, {
          inconsistent: true,
          error: leftBlocked
            ? 'The database update failed and the sign-in block could not be reverted. The account is blocked from signing in. Retry the action.'
            : 'The database update failed and the account could not be re-blocked. It can sign in but has no dashboard access. Retry the action.',
        });
      }

      default:
        return json(400, { error: 'Unknown action' });
    }
  };
}
