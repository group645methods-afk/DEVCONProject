-- =============================================================================
-- READ-ONLY Phase 1 pre-check. Changes nothing. Run BEFORE the Phase 1 migration
-- and paste the single "precheck" cell back for review.
-- No personal data: only counts, function source code and flags.
-- =============================================================================

select jsonb_pretty(jsonb_build_object(

  -- Exact live source of the existing security functions (compare with
  -- supabase/admin_profiles_security.sql and the signup trigger expectations).
  'function_sources', (
    select jsonb_object_agg(p.proname, pg_get_functiondef(p.oid))
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('guard_admin_profile_update', 'is_active_super_admin', 'handle_new_admin')),

  'admin_profiles_triggers', (
    select jsonb_agg(jsonb_build_object('trigger', t.tgname, 'enabled', t.tgenabled::text,
                                        'definition', pg_get_triggerdef(t.oid)))
      from pg_trigger t
     where t.tgrelid = 'public.admin_profiles'::regclass and not t.tgisinternal),

  'signup_trigger', (
    select jsonb_agg(jsonb_build_object('trigger', t.tgname, 'enabled', t.tgenabled::text,
                                        'definition', pg_get_triggerdef(t.oid)))
      from pg_trigger t
     where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal),

  'role_and_status_column_types', (
    select jsonb_object_agg(column_name, data_type)
      from information_schema.columns
     where table_schema = 'public' and table_name = 'admin_profiles' and column_name in ('role', 'status')),

  -- Item 6: data the new status-consistency constraint depends on.
  'profiles_by_role_and_status', (
    select jsonb_object_agg(k, n) from (
      select role::text || ' / ' || status::text as k, count(*) as n
        from public.admin_profiles group by 1) s),

  'constraint_precheck', jsonb_build_object(
    'disabled_rows_never_approved (will be backfilled to status_detail=rejected)',
      (select count(*) from public.admin_profiles where status::text = 'disabled' and role::text = 'pending'),
    'disabled_rows_with_role (will be backfilled to status_detail=deactivated)',
      (select count(*) from public.admin_profiles where status::text = 'disabled' and role::text <> 'pending'),
    'pending_status_with_a_role (allowed; grants nothing until approved)',
      (select count(*) from public.admin_profiles where status::text = 'pending' and role::text <> 'pending'),
    'active_status_with_pending_role (migration aborts if > 0)',
      (select count(*) from public.admin_profiles where status::text = 'active' and role::text = 'pending'),
    'profiles_without_auth_user',
      (select count(*) from public.admin_profiles ap where not exists (select 1 from auth.users u where u.id = ap.id))
  ),

  -- Item 5: pending accounts that could not be approved yet.
  'pending_accounts_email_unconfirmed', (
    select count(*) from public.admin_profiles ap join auth.users u on u.id = ap.id
     where ap.status::text = 'pending' and u.email_confirmed_at is null),

  'subjects_rls_enabled', (
    select relrowsecurity from pg_class where oid = to_regclass('public.subjects')),

  -- Security review: every public table, its RLS flags and what the API roles may do.
  'public_tables_rls', (
    select jsonb_object_agg(c.relname, jsonb_build_object('rls_enabled', c.relrowsecurity, 'rls_forced', c.relforcerowsecurity))
      from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')),

  'api_role_table_privileges', (
    select jsonb_object_agg(t, privs) from (
      select table_name::text as t,
             jsonb_object_agg(grantee, privileges) as privs
        from (select table_name, grantee::text, jsonb_agg(privilege_type::text order by privilege_type) as privileges
                from information_schema.role_table_grants
               where table_schema = 'public' and grantee in ('anon', 'authenticated')
               group by table_name, grantee) g
       group by table_name) s),

  -- Full text of every policy in public/storage (including public.subjects).
  'all_policies', (
    select jsonb_agg(jsonb_build_object(
             'table', schemaname || '.' || tablename, 'name', policyname, 'permissive', permissive,
             'command', cmd, 'roles', roles, 'using', qual, 'with_check', with_check)
           order by schemaname, tablename, policyname)
      from pg_policies
     where schemaname in ('public', 'storage')),

  -- Heuristic: policies open to signed-in users that do not obviously check the
  -- account's status. A disabled user keeps a valid access token until it expires,
  -- so these may still let them read or write. Review each one by hand.
  'policies_without_status_check', (
    select jsonb_agg(jsonb_build_object('table', schemaname || '.' || tablename, 'name', policyname, 'command', cmd,
                                        'using', qual, 'with_check', with_check))
      from pg_policies
     where schemaname = 'public'
       and (roles && array['authenticated', 'public']::name[])
       and coalesce(qual, '') || coalesce(with_check, '') !~* '(is_active_super_admin|is_active_admin|has_permission|status)'),

  'phase1_objects_already_present', (
    select jsonb_agg(c.relname::text) from pg_class c
     where c.relnamespace = 'public'::regnamespace
       and c.relname in ('roles', 'permissions', 'role_permissions', 'audit_logs', 'system_settings'))
)) as precheck;
