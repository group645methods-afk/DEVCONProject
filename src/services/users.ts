import { getSupabase } from './supabase';
import { DbError, invokeAdminUsers, isSchemaMissing, rpc, toDbError, unwrap } from './db';
import type { AdminProfile, PermissionInfo, RoleInfo, User } from '@/types';
import { ADMIN_ROLES } from '@/types';
import { humanize } from '@/utils';

const FULL_COLUMNS =
  'id, full_name, email, role, status, created_at, status_detail, status_reason, status_changed_at, status_changed_by, approved_at, approved_by';
const BASE_COLUMNS = 'id, full_name, email, role, status, created_at';

async function fetchProfiles(): Promise<AdminProfile[]> {
  const sb = getSupabase();
  const full = await sb.from('admin_profiles').select(FULL_COLUMNS).order('created_at', { ascending: false });
  // 42703 = column missing → Phase 1 migration not applied yet; fall back to the original columns.
  if (full.error?.code === '42703') {
    return unwrap(await sb.from('admin_profiles').select(BASE_COLUMNS).order('created_at', { ascending: false })) as AdminProfile[];
  }
  return unwrap(full) as AdminProfile[];
}

/** user id → chapter ids (memberships + headships visible to the caller). Empty if chapters are not set up. */
async function fetchChapterLinks(): Promise<Map<string, string[]>> {
  const sb = getSupabase();
  const links = new Map<string, string[]>();
  const add = (user: string | null, chapter: string) => {
    if (!user) return;
    links.set(user, [...(links.get(user) ?? []), chapter]);
  };
  const [members, chapters] = await Promise.all([
    sb.from('chapter_members').select('chapter_id, user_id'),
    sb.from('chapters').select('id, head_id'),
  ]);
  if (!members.error) for (const m of members.data ?? []) add(m.user_id as string, m.chapter_id as string);
  if (!chapters.error) for (const c of chapters.data ?? []) add(c.head_id as string | null, c.id as string);
  return links;
}

const toUser = (p: AdminProfile, chapterIds: string[]): User => ({
  id: p.id,
  name: p.full_name ?? '',
  email: p.email ?? '',
  role: p.role,
  status: p.status,
  // Original schema has no status_detail column: a disabled account that never had a role was rejected,
  // otherwise it was deactivated (the same rule the Phase 1 migration backfills).
  statusDetail: p.status_detail !== undefined
    ? p.status_detail ?? null
    : p.status === 'disabled' ? (p.role === 'pending' ? 'rejected' : 'deactivated') : null,
  statusReason: p.status_reason ?? null,
  joinedAt: p.created_at,
  approvedAt: p.approved_at ?? null,
  approvedBy: p.approved_by ?? null,
  statusChangedAt: p.status_changed_at ?? null,
  chapterIds,
});

/**
 * Original schema (Phase 1 migration not applied): the account functions do not exist yet,
 * so update the row directly. Only the existing admin_profiles_update_super_admin policy and
 * guard_admin_profile_update trigger allow this: an active Super Admin changing another account.
 */
async function withOriginalSchemaFallback(
  call: () => Promise<unknown>,
  id: string,
  patch: Partial<Pick<AdminProfile, 'role' | 'status' | 'full_name'>>,
): Promise<unknown> {
  try {
    return await call();
  } catch (e) {
    if (!isSchemaMissing(e)) throw e;
    const { data, error } = await getSupabase().from('admin_profiles').update(patch).eq('id', id).select(BASE_COLUMNS).maybeSingle();
    if (error) throw toDbError(error);
    if (!data) throw new DbError('You do not have permission to change this account.', '42501');
    return data;
  }
}

export const usersService = {
  /** Accounts visible to the caller (RLS: all for Super Admins, otherwise only yourself). */
  async list(): Promise<User[]> {
    const [profiles, links] = await Promise.all([fetchProfiles(), fetchChapterLinks()]);
    return profiles.map((p) => toUser(p, links.get(p.id) ?? []));
  },

  /** Role reference data from the database (falls back to the known values before Phase 1). */
  async roles(): Promise<RoleInfo[]> {
    const res = await getSupabase().from('roles').select('*').order('sort_order');
    if (res.error) {
      if (res.error.code === 'PGRST205') {
        return ADMIN_ROLES.map((r, i) => ({ role: r, label: humanize(r), description: '', sort_order: i, is_privileged: r === 'super_admin', assignable: r !== 'pending' }));
      }
      throw toDbError(res.error);
    }
    return res.data as RoleInfo[];
  },

  async permissions(): Promise<{ permissions: PermissionInfo[]; grants: { role: string; permission: string }[] }> {
    const sb = getSupabase();
    const [p, g] = await Promise.all([
      sb.from('permissions').select('*').order('module').order('permission'),
      sb.from('role_permissions').select('role, permission'),
    ]);
    return { permissions: unwrap(p) as PermissionInfo[], grants: unwrap(g) as { role: string; permission: string }[] };
  },

  approve: (id: string, role: string, note: string) => {
    if (!role || role === 'pending') return Promise.reject(new DbError('Select the role this person will have.', '22023'));
    return withOriginalSchemaFallback(() => rpc('admin_approve_account', { p_user_id: id, p_role: role, p_note: note || null }), id, { role, status: 'active' });
  },
  reject: (id: string, reason: string) =>
    withOriginalSchemaFallback(() => rpc('admin_reject_account', { p_user_id: id, p_reason: reason }), id, { status: 'disabled' }),
  setRole: (id: string, role: string, reason?: string) =>
    withOriginalSchemaFallback(() => rpc('admin_set_role', { p_user_id: id, p_role: role, p_reason: reason || null }), id, { role }),
  deactivate: (id: string, reason: string) =>
    withOriginalSchemaFallback(() => rpc('admin_set_account_status', { p_user_id: id, p_action: 'deactivate', p_reason: reason }), id, { status: 'disabled' }),
  reactivate: (id: string, reason?: string) =>
    withOriginalSchemaFallback(() => rpc('admin_set_account_status', { p_user_id: id, p_action: 'reactivate', p_reason: reason || null }), id, { status: 'active' }),
  updateName: (id: string, name: string) =>
    withOriginalSchemaFallback(() => rpc('admin_update_profile', { p_user_id: id, p_full_name: name }), id, { full_name: name.trim() }),
  updateOwnName: (name: string) => rpc('update_own_profile', { p_full_name: name }),

  /** Suspension also blocks sign-in in Supabase Auth, so it runs in the admin-users Edge Function. */
  suspend: (id: string, reason: string) => invokeAdminUsers({ action: 'suspend', user_id: id, reason }),
  unsuspend: (id: string, reason?: string) => invokeAdminUsers({ action: 'unsuspend', user_id: id, reason: reason || null }),
  invite: (email: string, fullName: string) =>
    invokeAdminUsers<{ user_id: string }>({ action: 'invite', email, full_name: fullName, redirect_to: `${window.location.origin}/login` }),

  async sendPasswordReset(email: string): Promise<void> {
    const { error } = await getSupabase().auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/login` });
    if (error) throw new DbError(/rate limit/i.test(error.message) ? 'Too many requests. Please wait a few minutes and try again.' : error.message);
  },

  suspensionMismatches: () =>
    rpc<{ user_id: string; email: string | null; status: string; status_detail: string | null; banned_until: string | null; issue: string }[]>(
      'admin_list_suspension_mismatches'),
};
