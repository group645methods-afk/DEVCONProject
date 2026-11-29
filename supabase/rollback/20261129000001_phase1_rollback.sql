-- =============================================================================
-- ROLLBACK for Phase 1 (revision 2). Only run if you need to undo Phase 1.
--
-- DESTRUCTIVE: permanently deletes the audit log, system settings, the permission
-- matrix and the approval-tracking columns (approved_by, status_detail, ...).
-- Export audit_logs first (Table Editor → audit_logs → Export) if you need it.
--
-- BEFORE running: lift any suspensions in Supabase Auth (Authentication → Users →
-- the user → Unban), because suspension state is lost with status_detail.
-- Accounts that were suspended or deactivated remain status = 'disabled'.
--
-- Restores the pre-Phase-1 update policy and table privileges on admin_profiles.
-- Does not touch subjects, handle_new_admin(), guard_admin_profile_update() or
-- is_active_super_admin().
-- =============================================================================

begin;

-- Account-management and service functions
drop function if exists public.admin_list_suspension_mismatches();
drop function if exists public.admin_update_setting(text, jsonb);
drop function if exists public.update_own_profile(text);
drop function if exists public.admin_update_profile(uuid, text);
drop function if exists public.service_suspension_change(uuid, uuid, text, text, boolean);
drop function if exists public.admin_set_account_status(uuid, text, text);
drop function if exists public.admin_set_role(uuid, text, text);
drop function if exists public.admin_reject_account(uuid, text);
drop function if exists public.admin_approve_account(uuid, text, text);

-- Triggers and constraint added to admin_profiles
drop trigger if exists admin_profiles_audit on public.admin_profiles;
drop trigger if exists admin_profiles_set_updated_at on public.admin_profiles;
alter table public.admin_profiles drop constraint if exists admin_profiles_status_consistency;

-- New tables (their own triggers and policies go with them)
drop table if exists public.system_settings;
drop table if exists public.audit_logs;
drop table if exists public.role_permissions;
drop table if exists public.permissions;
drop table if exists public.roles;

-- Helper functions
drop function if exists public.purge_audit_logs(interval);
drop function if exists public.audit_row_change();
drop function if exists public.set_audit_context(text, text, uuid);
drop function if exists public.write_audit_log(text, text, text, text, text, jsonb, jsonb, jsonb, uuid);
drop function if exists public.prevent_audit_log_changes();
drop function if exists public.set_updated_at();
drop function if exists public.require_permission(text);
drop function if exists public.my_access();
drop function if exists public.is_active_admin();
drop function if exists public.has_permission(text);
drop function if exists public.has_permission_for(uuid, text);

-- Columns added to admin_profiles (their constraints are dropped with them)
alter table public.admin_profiles
  drop column if exists status_detail,
  drop column if exists status_reason,
  drop column if exists status_changed_at,
  drop column if exists status_changed_by,
  drop column if exists approved_at,
  drop column if exists approved_by,
  drop column if exists updated_at;

drop index if exists public.admin_profiles_status_idx;
drop index if exists public.admin_profiles_role_idx;
drop index if exists public.admin_profiles_created_at_idx;
drop index if exists public.admin_profiles_email_lower_idx;

-- Restore the original update path and Supabase's default table privileges
grant insert, update, delete, truncate on public.admin_profiles to anon, authenticated;

drop policy if exists "admin_profiles_update_super_admin" on public.admin_profiles;
create policy "admin_profiles_update_super_admin"
  on public.admin_profiles for update
  to authenticated
  using (public.is_active_super_admin() and id <> auth.uid())
  with check (public.is_active_super_admin() and id <> auth.uid());

commit;
