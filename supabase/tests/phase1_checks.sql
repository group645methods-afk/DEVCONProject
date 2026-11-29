-- =============================================================================
-- Phase 1 security checks (revision 3). Run AFTER the Phase 1 migration,
-- in Supabase → SQL Editor. (The same file also runs offline: supabase/tests/local.)
--
-- Covers: anonymous access, signup + guard triggers, all seven roles against the
-- expected matrix, self-change blocks, approval/rejection/status changes, email
-- confirmation, suspension (service-only path, validate-only, mismatch report),
-- audit-log integrity, status consistency, and an exposure scan of every public
-- table for disabled-account tokens and anonymous visitors.
-- The Edge Function's Auth/compensation sequence is tested offline (run-local.mjs),
-- because Supabase Auth bans cannot be exercised from SQL.
--
-- NOTHING IS SAVED. The script always ends by raising an error, which rolls back
-- every change it made (test users, role changes, audit rows). The error message
-- IS the report: every line should start with PASS (INFO/SKIP lines explain gaps).
--
-- Identities are simulated exactly as Supabase does it: by switching to the
-- anon / authenticated / service_role database role and setting request.jwt.claims.
--
-- Test users: the script first tries to create throwaway users in auth.users,
-- which also exercises the real signup trigger. If the SQL Editor role is not
-- allowed to insert into auth.users, it falls back to the two newest PENDING
-- accounts (register two test accounts in the app first; the second-newest must
-- have confirmed its email). Fallback role changes are rolled back too.
-- =============================================================================

do $$
declare
  v_super       uuid;
  v_actor       uuid;      -- takes each of the seven roles in turn
  v_target      uuid;      -- account that gets approved, managed, suspended
  v_unconfirmed uuid;      -- synthetic only: email not confirmed
  v_new         uuid;      -- synthetic only: checks the signup trigger
  v_mode        text;

  -- Expected matrix, written out independently of the migration.
  v_expected jsonb := '{
    "super_admin": ["announcements.manage","attendance.manage","audit.view","chapters.manage","chapters.manage_members","chapters.view","events.manage","events.publish","events.view","lessons.archive","lessons.create","lessons.edit_any","lessons.publish","lessons.review","lessons.view","permissions.view","registrations.manage","registrations.view","reports.export","reports.view","settings.manage","settings.view","users.approve","users.edit","users.invite","users.manage_roles","users.manage_status","users.view"],
    "chapter_head": ["attendance.manage","chapters.manage_members","chapters.view","events.manage","events.view","lessons.view","permissions.view","registrations.manage","registrations.view","reports.view"],
    "operations": ["announcements.manage","attendance.manage","chapters.view","events.manage","events.publish","events.view","permissions.view","registrations.manage","registrations.view","reports.export","reports.view"],
    "finance": ["chapters.view","events.view","permissions.view","reports.export","reports.view"],
    "curriculum_evaluator": ["chapters.view","events.view","lessons.archive","lessons.create","lessons.edit_any","lessons.publish","lessons.review","lessons.view","permissions.view","reports.view"],
    "lead_learner": ["chapters.view","events.view","lessons.create","lessons.view","permissions.view"],
    "pending": []
  }';

  v_cases jsonb := '[]';
  v_role  text;
  v_perms text;
  c       record;
  v_sql   text;
  v_out   text;
  v_msg   text;
  v_ok    boolean;
  v_pass  integer := 0;
  v_fail  integer := 0;
  v_warn  integer := 0;
  v_tab   text;
  v_who   text;
  v_allowed bigint;
  n       bigint;
  r       text := '';
begin
  -- ------------------------------------------------------------------ setup
  select id into v_super from public.admin_profiles
   where role = 'super_admin' and status = 'active' order by created_at limit 1;
  if v_super is null then
    raise exception 'No active super_admin found; cannot run checks.';
  end if;

  begin
    v_new := gen_random_uuid(); v_actor := gen_random_uuid();
    v_target := gen_random_uuid(); v_unconfirmed := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated',
           'phase1-' || u.id || '@example.invalid', '', u.confirmed,
           '{"provider":"email","providers":["email"]}'::jsonb,
           jsonb_build_object('full_name', u.name), now(), now()
      from (values (v_new, 'Phase1 New', now()), (v_actor, 'Phase1 Actor', now()),
                   (v_target, 'Phase1 Target', now()), (v_unconfirmed, 'Phase1 Unconfirmed', null::timestamptz))
           as u(id, name, confirmed);
    v_mode := 'synthetic';
    r := r || E'INFO using synthetic test users (rolled back at the end)\n';
  exception when others then
    v_mode := 'existing'; v_new := null; v_unconfirmed := null;
    r := r || format(E'INFO cannot create test users in auth.users (%s); using the two newest pending accounts\n', sqlerrm);
    select id into v_actor from public.admin_profiles
     where status = 'pending' order by created_at desc limit 1;
    select id into v_target from public.admin_profiles
     where status = 'pending' and id <> v_actor order by created_at desc limit 1;
    if v_actor is null or v_target is null then
      raise exception 'Fallback needs two pending accounts. Register two test accounts in the app (confirm the email of the older one) and re-run.';
    end if;
  end;

  -- Builds one case: (name, identity, sql, expected outcome).
  -- Identities: anon | super | actor | target | service | system | system_as_target | system_as_super
  -- Expected:   ok | error | <SQLSTATE> | denied (= ok or 42501, for "must see zero rows" asserts)
  -- Asserts are written as  select 1/(case when <condition> then 1 else 0 end)  → 22012 when false.

  -- ---------------------------------------------------- A. anonymous visitor
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('A1 anon cannot read audit_logs', 'anon',
      'select 1/(case when (select count(*) from public.audit_logs) = 0 then 1 else 0 end)', 'denied'),
    jsonb_build_array('A2 anon cannot read private settings', 'anon',
      'select 1/(case when (select count(*) from public.system_settings where not is_public) = 0 then 1 else 0 end)', 'ok'),
    jsonb_build_array('A3 anon can read public settings', 'anon',
      'select 1/(case when exists (select 1 from public.system_settings where key = ''organization_name'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('A4 anon cannot read the permission matrix', 'anon',
      'select 1/(case when (select count(*) from public.role_permissions) = 0 then 1 else 0 end)', 'denied'),
    jsonb_build_array('A5 anon cannot read admin_profiles', 'anon',
      'select 1/(case when (select count(*) from public.admin_profiles) = 0 then 1 else 0 end)', 'denied'),
    jsonb_build_array('A6 anon cannot call admin_approve_account', 'anon',
      'select public.admin_approve_account(''{target}'', ''lead_learner'', null)', '42501'),
    jsonb_build_array('A7 anon cannot call my_access', 'anon',
      'select public.my_access()', '42501'),
    jsonb_build_array('A8 anon cannot call service_suspension_change', 'anon',
      'select public.service_suspension_change(''{super}'', ''{target}'', ''suspend'', ''test'', false)', '42501')
  );

  -- ------------------------------------------ B. signup trigger + guard trigger
  if v_mode = 'synthetic' then
    v_cases := v_cases || jsonb_build_array(
      jsonb_build_array('B1 signup trigger created a pending profile with full_name from metadata', 'system',
        'select 1/(case when exists (select 1 from public.admin_profiles where id = ''{new}'' and role = ''pending'' and status = ''pending'' and full_name = ''Phase1 New'' and status_detail is null) then 1 else 0 end)', 'ok'),
      jsonb_build_array('B2 registration audited with role/status only (no name or email)', 'system',
        'select 1/(case when exists (select 1 from public.audit_logs where action = ''admin_profile.created'' and entity_id = ''{new}'' and new_values ?& array[''role'',''status''] and not new_values ? ''email'' and not new_values ? ''full_name'') then 1 else 0 end)', 'ok')
    );
  else
    r := r || E'SKIP B1-B2 signup trigger checks (need synthetic users)\n';
  end if;

  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('B3 guard trigger blocks a user changing their own role/status', 'system_as_target',
      'update public.admin_profiles set role = ''super_admin'', status = ''active'' where id = ''{target}''', '42501'),
    jsonb_build_array('B4 guard trigger blocks email changes', 'system_as_super',
      'update public.admin_profiles set email = ''changed@example.invalid'' where id = ''{target}''', '42501'),
    jsonb_build_array('B5 guard trigger blocks a non-super-admin changing another account', 'system_as_target',
      'update public.admin_profiles set status = ''disabled'', status_detail = ''deactivated'' where id = ''{super}''', '42501')
  );

  -- ------------------------------------------------ C. permission matrix
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('C1 exactly 7 roles and 28 permissions', 'system',
      'select 1/(case when (select count(*) from public.roles) = 7 and (select count(*) from public.permissions) = 28 then 1 else 0 end)', 'ok'),
    jsonb_build_array('C2 role_permissions matches the expected matrix exactly', 'system',
      format('select 1/(case when not exists ((select role, permission from public.role_permissions) except (select e.key, p from jsonb_each(%L::jsonb) e, jsonb_array_elements_text(e.value) p)) and not exists ((select e.key, p from jsonb_each(%L::jsonb) e, jsonb_array_elements_text(e.value) p) except (select role, permission from public.role_permissions)) then 1 else 0 end)',
             v_expected, v_expected), 'ok')
  );

  foreach v_role in array array['super_admin','chapter_head','operations','finance','curriculum_evaluator','lead_learner','pending'] loop
    select coalesce(array_agg(p order by p), '{}')::text into v_perms
      from jsonb_array_elements_text(v_expected -> v_role) p;

    v_cases := v_cases || jsonb_build_array(
      jsonb_build_array(format('C %s: set test actor to this role', v_role), 'system',
        format('update public.admin_profiles set role = %L, status = %L, status_detail = null where id = ''{actor}''',
               v_role, case when v_role = 'pending' then 'pending' else 'active' end), 'ok'),
      jsonb_build_array(format('C %s: my_access() returns exactly the expected permissions', v_role), 'actor',
        format('select 1/(case when (select coalesce(array_agg(p order by p), ''{}'') from jsonb_array_elements_text(public.my_access() -> ''permissions'') p) = %L::text[] then 1 else 0 end)', v_perms), 'ok')
    );

    if v_role <> 'super_admin' then
      v_cases := v_cases || jsonb_build_array(
        jsonb_build_array(format('C %s: cannot approve', v_role), 'actor',
          'select public.admin_approve_account(''{target}'', ''lead_learner'', null)', '42501'),
        jsonb_build_array(format('C %s: cannot reject', v_role), 'actor',
          'select public.admin_reject_account(''{target}'', ''not allowed'')', '42501'),
        jsonb_build_array(format('C %s: cannot change roles', v_role), 'actor',
          'select public.admin_set_role(''{super}'', ''lead_learner'', null)', '42501'),
        jsonb_build_array(format('C %s: cannot deactivate accounts', v_role), 'actor',
          'select public.admin_set_account_status(''{super}'', ''deactivate'', ''not allowed'')', '42501'),
        jsonb_build_array(format('C %s: cannot edit other profiles', v_role), 'actor',
          'select public.admin_update_profile(''{super}'', ''x'')', '42501'),
        jsonb_build_array(format('C %s: cannot change settings', v_role), 'actor',
          'select public.admin_update_setting(''organization_name'', ''"x"''::jsonb)', '42501'),
        jsonb_build_array(format('C %s: cannot call the service-only suspension function', v_role), 'actor',
          'select public.service_suspension_change(''{actor}'', ''{target}'', ''suspend'', ''x'', false)', '42501'),
        jsonb_build_array(format('C %s: cannot read audit_logs', v_role), 'actor',
          'select 1/(case when (select count(*) from public.audit_logs) = 0 then 1 else 0 end)', 'denied'),
        jsonb_build_array(format('C %s: sees only own admin profile', v_role), 'actor',
          'select 1/(case when (select count(*) from public.admin_profiles) = 1 then 1 else 0 end)', 'ok')
      );
    end if;

    if v_role = 'finance' then
      v_cases := v_cases || jsonb_build_array(
        jsonb_build_array('C finance: has no access to individual registration records (registrations.view)', 'actor',
          'select 1/(case when not public.has_permission(''registrations.view'') and not public.has_permission(''registrations.manage'') then 1 else 0 end)', 'ok')
      );
    end if;

    if v_role = 'pending' then
      v_cases := v_cases || jsonb_build_array(
        jsonb_build_array('C pending: is_active_admin() is false', 'actor',
          'select 1/(case when not public.is_active_admin() then 1 else 0 end)', 'ok'),
        jsonb_build_array('C pending: can edit own name, role/status unchanged', 'actor',
          'select 1/(case when (select role = ''pending'' and status = ''pending'' and full_name = ''Renamed'' from public.update_own_profile(''Renamed'')) then 1 else 0 end)', 'ok')
      );
    end if;
  end loop;

  -- ---------------------------------------- D. self-changes are always blocked
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('D1 super admin cannot change own role', 'super',
      'select public.admin_set_role(''{super}'', ''lead_learner'', null)', '42501'),
    jsonb_build_array('D2 super admin cannot deactivate self', 'super',
      'select public.admin_set_account_status(''{super}'', ''deactivate'', ''self test'')', '42501'),
    jsonb_build_array('D3 super admin cannot approve/re-role self', 'super',
      'select public.admin_approve_account(''{super}'', ''lead_learner'', null)', '42501'),
    jsonb_build_array('D4 direct UPDATE of own row is refused', 'super',
      'update public.admin_profiles set role = ''lead_learner'' where id = ''{super}''', '42501'),
    jsonb_build_array('D5 direct UPDATE of another row is refused', 'super',
      'update public.admin_profiles set full_name = ''direct'' where id = ''{target}''', '42501'),
    jsonb_build_array('D6 service function refuses actor = target', 'service',
      'select public.service_suspension_change(''{super}'', ''{super}'', ''suspend'', ''self test'', false)', '42501'),
    jsonb_build_array('D7 pending user cannot approve itself', 'actor',
      'select public.admin_approve_account(''{actor}'', ''super_admin'', null)', '42501')
  );

  -- ---------------------------------------------- E. approval and management
  if v_mode = 'synthetic' then
    v_cases := v_cases || jsonb_build_array(
      jsonb_build_array('E1 cannot approve an account whose email is unconfirmed', 'super',
        'select public.admin_approve_account(''{unconfirmed}'', ''lead_learner'', null)', '22023'));
  else
    r := r || E'SKIP E1 unconfirmed-email check (need synthetic users)\n';
  end if;

  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('E2 reject requires a reason', 'super',
      'select public.admin_reject_account(''{target}'', '' '')', '22023'),
    jsonb_build_array('E3 cannot approve with the pending role', 'super',
      'select public.admin_approve_account(''{target}'', ''pending'', null)', '22023'),
    jsonb_build_array('E4 reject a pending registration', 'super',
      'select public.admin_reject_account(''{target}'', ''phase 1 test reject'')', 'ok'),
    jsonb_build_array('E5 rejected → disabled/rejected with reason, profile kept', 'system',
      'select 1/(case when exists (select 1 from public.admin_profiles where id = ''{target}'' and status = ''disabled'' and status_detail = ''rejected'' and status_reason = ''phase 1 test reject'' and status_changed_by = ''{super}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('E6 rejection audited with actor and reason', 'system',
      'select 1/(case when (select count(*) from public.audit_logs where action = ''account.rejected'' and entity_id = ''{target}'' and actor_id = ''{super}'' and reason = ''phase 1 test reject'') = 1 then 1 else 0 end)', 'ok'),
    jsonb_build_array('E7 approve the rejected account', 'super',
      'select public.admin_approve_account(''{target}'', ''lead_learner'', ''phase 1 test approve'')', 'ok'),
    jsonb_build_array('E8 approved → active, role, approver recorded', 'system',
      'select 1/(case when exists (select 1 from public.admin_profiles where id = ''{target}'' and status = ''active'' and role = ''lead_learner'' and approved_by = ''{super}'' and approved_at is not null and status_detail is null) then 1 else 0 end)', 'ok'),
    jsonb_build_array('E9 approval audited with actor, reason and old/new values', 'system',
      'select 1/(case when exists (select 1 from public.audit_logs where action = ''account.approved'' and entity_id = ''{target}'' and actor_id = ''{super}'' and reason = ''phase 1 test approve'' and old_values ->> ''status'' = ''disabled'' and new_values ->> ''status'' = ''active'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('E10 cannot approve an already active account', 'super',
      'select public.admin_approve_account(''{target}'', ''lead_learner'', null)', '22023'),
    jsonb_build_array('E11 change role', 'super',
      'select public.admin_set_role(''{target}'', ''curriculum_evaluator'', ''phase 1 test'')', 'ok'),
    jsonb_build_array('E12 role change audited', 'system',
      'select 1/(case when exists (select 1 from public.audit_logs where action = ''account.role_changed'' and entity_id = ''{target}'' and actor_id = ''{super}'' and new_values ->> ''role'' = ''curriculum_evaluator'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('E13 deactivate requires a reason', 'super',
      'select public.admin_set_account_status(''{target}'', ''deactivate'', null)', '22023'),
    jsonb_build_array('E14 deactivate', 'super',
      'select public.admin_set_account_status(''{target}'', ''deactivate'', ''phase 1 test'')', 'ok'),
    jsonb_build_array('E15 deactivated account has no permissions', 'target',
      'select 1/(case when jsonb_array_length(public.my_access() -> ''permissions'') = 0 then 1 else 0 end)', 'ok'),
    jsonb_build_array('E16 reactivate a deactivated account', 'super',
      'select public.admin_set_account_status(''{target}'', ''reactivate'', null)', 'ok'),
    jsonb_build_array('E17 deactivate + reactivate audited', 'system',
      'select 1/(case when (select count(*) from public.audit_logs where entity_id = ''{target}'' and actor_id = ''{super}'' and action in (''account.deactivated'', ''account.reactivated'')) = 2 then 1 else 0 end)', 'ok'),
    jsonb_build_array('E18 settings reject a value of the wrong type', 'super',
      'select public.admin_update_setting(''enable_ai_deck_drafting'', ''"yes"''::jsonb)', '22023'),
    jsonb_build_array('E19 super admin can change a setting (audited)', 'super',
      'select public.admin_update_setting(''support_email'', ''"phase1@example.invalid"''::jsonb)', 'ok'),
    jsonb_build_array('E20 setting change audited', 'system',
      'select 1/(case when exists (select 1 from public.audit_logs where action = ''setting.updated'' and entity_id = ''support_email'' and actor_id = ''{super}'') then 1 else 0 end)', 'ok')
  );

  -- ---------------------------------- F. suspension cannot bypass the Edge Function
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('F1 browser RPC has no suspend action', 'super',
      'select public.admin_set_account_status(''{target}'', ''suspend'', ''bypass attempt'')', '22023'),
    jsonb_build_array('F2 browser cannot call the service-only suspension function', 'super',
      'select public.service_suspension_change(''{super}'', ''{target}'', ''suspend'', ''bypass attempt'', false)', '42501'),
    jsonb_build_array('F3 service function re-checks the actor''s permission', 'service',
      'select public.service_suspension_change(''{actor}'', ''{target}'', ''suspend'', ''actor is pending'', false)', '42501'),
    jsonb_build_array('F4 suspension requires a reason', 'service',
      'select public.service_suspension_change(''{super}'', ''{target}'', ''suspend'', null, false)', '22023'),
    jsonb_build_array('F5 validate-only call', 'service',
      'select public.service_suspension_change(''{super}'', ''{target}'', ''suspend'', ''phase 1 test'', true)', 'ok'),
    jsonb_build_array('F6 validate-only changed nothing', 'system',
      'select 1/(case when exists (select 1 from public.admin_profiles where id = ''{target}'' and status = ''active'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('F7 suspend (as the Edge Function would, after blocking in Auth)', 'service',
      'select public.service_suspension_change(''{super}'', ''{target}'', ''suspend'', ''phase 1 test'', false)', 'ok'),
    jsonb_build_array('F8 suspended → disabled/suspended', 'system',
      'select 1/(case when exists (select 1 from public.admin_profiles where id = ''{target}'' and status = ''disabled'' and status_detail = ''suspended'' and status_changed_by = ''{super}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('F9 suspension audited with the Edge Function caller as actor', 'system',
      'select 1/(case when exists (select 1 from public.audit_logs where action = ''account.suspended'' and entity_id = ''{target}'' and actor_id = ''{super}'' and reason = ''phase 1 test'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('F10 browser RPC cannot lift a suspension', 'super',
      'select public.admin_set_account_status(''{target}'', ''reactivate'', null)', '22023'),
    jsonb_build_array('F11 reinstate through the service function', 'service',
      'select public.service_suspension_change(''{super}'', ''{target}'', ''unsuspend'', null, false)', 'ok'),
    jsonb_build_array('F12 reinstated → active, audited', 'system',
      'select 1/(case when exists (select 1 from public.admin_profiles where id = ''{target}'' and status = ''active'') and exists (select 1 from public.audit_logs where action = ''account.unsuspended'' and entity_id = ''{target}'' and actor_id = ''{super}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('F13 mismatch report requires users.manage_status', 'actor',
      'select count(*) from public.admin_list_suspension_mismatches()', '42501'),
    jsonb_build_array('F14 mismatch report is empty when Auth and DB agree', 'super',
      'select 1/(case when not exists (select 1 from public.admin_list_suspension_mismatches() m where m.user_id = ''{target}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('F15 simulate an interrupted suspension (blocked in Auth, still active)', 'system',
      'update auth.users set banned_until = now() + interval ''1 day'' where id = ''{target}''', 'ok'),
    jsonb_build_array('F16 mismatch report shows the interrupted suspension', 'super',
      'select 1/(case when exists (select 1 from public.admin_list_suspension_mismatches() m where m.user_id = ''{target}'' and m.issue like ''Blocked in Supabase Auth%'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('F17 clear the simulated Auth block', 'system',
      'update auth.users set banned_until = null where id = ''{target}''', 'ok')
  );

  -- ------------------------------------------------ G. audit log integrity
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('G1 super admin can read audit_logs', 'super',
      'select 1/(case when (select count(*) from public.audit_logs) > 0 then 1 else 0 end)', 'ok'),
    jsonb_build_array('G2 browser cannot write audit rows', 'super',
      'select public.write_audit_log(''forged.action'', ''x'', ''x'')', '42501'),
    jsonb_build_array('G3 browser cannot delete audit rows', 'super',
      'delete from public.audit_logs', '42501'),
    jsonb_build_array('G4 even the database owner cannot update audit rows', 'system',
      'update public.audit_logs set reason = ''tampered'' where id = (select max(id) from public.audit_logs)', '42501'),
    jsonb_build_array('G5 even the database owner cannot delete audit rows directly', 'system',
      'delete from public.audit_logs where id = (select max(id) from public.audit_logs)', '42501'),
    jsonb_build_array('G6 service role cannot purge audit logs', 'service',
      'select public.purge_audit_logs(interval ''400 days'')', '42501'),
    jsonb_build_array('G7 purge refuses retention shorter than 365 days', 'system',
      'select public.purge_audit_logs(interval ''30 days'')', '22023')
  );

  -- ---------------------------------------------- H. status consistency constraint
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('H1 active + status_detail rejected', 'system',
      'update public.admin_profiles set status_detail = ''rejected'' where id = ''{target}''', '23514'),
    jsonb_build_array('H2 pending status with a status_detail', 'system',
      'update public.admin_profiles set status = ''pending'', status_detail = ''deactivated'' where id = ''{target}''', '23514'),
    jsonb_build_array('H3 disabled without status_detail', 'system',
      'update public.admin_profiles set status = ''disabled'' where id = ''{target}''', '23514'),
    jsonb_build_array('H4 active with the pending role', 'system',
      'update public.admin_profiles set role = ''pending'' where id = ''{target}''', '23514')
  );

  -- ------------------------------------- P. pending account with a pre-assigned role
  -- (the live database has one: role lead_learner, status pending)
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('P1 a pending account may carry a pre-assigned role', 'system',
      'update public.admin_profiles set role = ''lead_learner'', status = ''pending'', status_detail = null where id = ''{actor}''', 'ok'),
    jsonb_build_array('P2 pre-assigned role grants no permissions', 'actor',
      'select 1/(case when jsonb_array_length(public.my_access() -> ''permissions'') = 0 and not public.is_active_admin() and not public.has_permission(''lessons.view'') and not public.has_permission(''chapters.view'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('P3 pending account cannot read the audit log or matrix', 'actor',
      'select 1/(case when (select count(*) from public.audit_logs) = 0 and (select count(*) from public.role_permissions) = 0 then 1 else 0 end)', 'denied'),
    jsonb_build_array('P4 pending account cannot change its own role directly', 'actor',
      'update public.admin_profiles set role = ''super_admin'' where id = ''{actor}''', '42501'),
    jsonb_build_array('P5 pending account cannot activate itself directly', 'actor',
      'update public.admin_profiles set status = ''active'' where id = ''{actor}''', '42501'),
    jsonb_build_array('P6 pending account cannot change its own role through the functions', 'actor',
      'select public.admin_set_role(''{actor}'', ''super_admin'', null)', '42501'),
    jsonb_build_array('P7 roles of unapproved accounts cannot be changed (choose it when approving)', 'super',
      'select public.admin_set_role(''{actor}'', ''curriculum_evaluator'', null)', '22023'),
    jsonb_build_array('P8 approval requires an explicit role (null)', 'super',
      'select public.admin_approve_account(''{actor}'', null, null)', '22023'),
    jsonb_build_array('P9 approval requires an explicit role (empty)', 'super',
      'select public.admin_approve_account(''{actor}'', '''', null)', '22023'),
    jsonb_build_array('P10 the pre-assigned role is unchanged by failed attempts', 'system',
      'select 1/(case when exists (select 1 from public.admin_profiles where id = ''{actor}'' and role = ''lead_learner'' and status = ''pending'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('P11 reject a pending account that has a pre-assigned role', 'super',
      'select public.admin_reject_account(''{actor}'', ''phase 1 pre-assigned test'')', 'ok'),
    jsonb_build_array('P12 rejected → disabled/rejected; role kept but grants nothing', 'actor',
      'select 1/(case when (select status = ''disabled'' and status_detail = ''rejected'' and role = ''lead_learner'' from public.admin_profiles where id = ''{actor}'') and jsonb_array_length(public.my_access() -> ''permissions'') = 0 then 1 else 0 end)', 'ok'),
    jsonb_build_array('P13 rejected accounts cannot be reactivated (only approved)', 'super',
      'select public.admin_set_account_status(''{actor}'', ''reactivate'', null)', '22023')
  );
  if v_mode = 'synthetic' then
    v_cases := v_cases || jsonb_build_array(
      jsonb_build_array('P14 re-approve the rejected account with an explicitly chosen role', 'super',
        'select 1/(case when (public.admin_approve_account(''{actor}'', ''curriculum_evaluator'', ''role confirmed'')).role = ''curriculum_evaluator'' then 1 else 0 end)', 'ok'),
      jsonb_build_array('P15 re-approval is audited with the chosen role', 'system',
        'select 1/(case when exists (select 1 from public.audit_logs where action = ''account.approved'' and entity_id = ''{actor}'' and new_values ->> ''role'' = ''curriculum_evaluator'' and old_values ->> ''status'' = ''disabled'') then 1 else 0 end)', 'ok')
    );
  else
    r := r || E'SKIP P14-P15 re-approval checks (need synthetic users with confirmed email)\n';
  end if;

  -- --------------------------------------------- L. least privilege on admin_profiles
  v_cases := v_cases || jsonb_build_array(
    -- L1: effective privileges (has_table_privilege follows role inheritance) for the two API roles.
    jsonb_build_array('L1 effective: anon has no privileges on admin_profiles; authenticated has SELECT only', 'system',
      'select 1/(case when not has_table_privilege(''anon'', ''public.admin_profiles'', ''SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'')
                        and has_table_privilege(''authenticated'', ''public.admin_profiles'', ''SELECT'')
                        and not has_table_privilege(''authenticated'', ''public.admin_profiles'', ''INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'')
                   then 1 else 0 end)', 'ok'),
    -- L1b: catalog ACL (aclexplode over pg_class.relacl; grantee oid 0 = PUBLIC).
    jsonb_build_array('L1b catalog ACL: no grants to PUBLIC or anon; authenticated holds exactly SELECT', 'system',
      'select 1/(case when (select count(*) from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault(''r'', c.relowner))) a
                             where c.oid = ''public.admin_profiles''::regclass and a.grantee = 0) = 0
                        and (select count(*) from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault(''r'', c.relowner))) a
                             where c.oid = ''public.admin_profiles''::regclass and a.grantee = ''anon''::regrole) = 0
                        and (select array_agg(a.privilege_type order by a.privilege_type)
                               from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault(''r'', c.relowner))) a
                              where c.oid = ''public.admin_profiles''::regclass and a.grantee = ''authenticated''::regrole) = array[''SELECT'']
                   then 1 else 0 end)', 'ok'),
    jsonb_build_array('L2 MAINTAIN removed from anon/authenticated on PostgreSQL 17+', 'system',
      'select 1/(case when current_setting(''server_version_num'')::int < 170000 then 1
                      when has_table_privilege(''anon'', ''public.admin_profiles'', ''MAINTAIN'') then 0
                      when has_table_privilege(''authenticated'', ''public.admin_profiles'', ''MAINTAIN'') then 0
                      else 1 end)', 'ok'),
    jsonb_build_array('L3 signed-in users cannot truncate admin_profiles', 'super',
      'truncate public.admin_profiles', '42501'),
    jsonb_build_array('L4 visitors cannot truncate admin_profiles', 'anon',
      'truncate public.admin_profiles', '42501')
  );

  -- ------------------------------------------------------------ run all cases
  for c in select x ->> 0 as name, x ->> 1 as who, x ->> 2 as sql, x ->> 3 as expect
             from jsonb_array_elements(v_cases) with ordinality t(x, ord) order by ord loop
    execute 'reset role';
    perform set_config('request.jwt.claims', '', true);
    begin
      if c.who = 'anon' then
        perform set_config('request.jwt.claims', '{"role":"anon"}', true);
        execute 'set local role anon';
      elsif c.who = 'service' then
        perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
        execute 'set local role service_role';
      elsif c.who in ('super', 'actor', 'target') then
        perform set_config('request.jwt.claims',
          json_build_object('sub', case c.who when 'super' then v_super when 'actor' then v_actor else v_target end,
                            'role', 'authenticated')::text, true);
        execute 'set local role authenticated';
      elsif c.who in ('system_as_super', 'system_as_target') then
        -- Database owner with a user's JWT: reaches the guard trigger directly.
        perform set_config('request.jwt.claims',
          json_build_object('sub', case c.who when 'system_as_super' then v_super else v_target end,
                            'role', 'authenticated')::text, true);
      end if; -- 'system' = database owner, no JWT
    exception when others then
      v_fail := v_fail + 1;
      r := r || format(E'FAIL %s  [could not act as %s: %s]\n', c.name, c.who, sqlerrm);
      continue;
    end;

    v_sql := replace(replace(replace(replace(replace(c.sql,
               '{super}', v_super::text), '{actor}', v_actor::text), '{target}', v_target::text),
               '{unconfirmed}', coalesce(v_unconfirmed::text, '')), '{new}', coalesce(v_new::text, ''));
    begin
      execute v_sql;
      v_out := 'ok'; v_msg := '';
    exception when others then
      v_out := sqlstate; v_msg := sqlerrm;
    end;

    v_ok := case c.expect
              when 'ok'     then v_out = 'ok'
              when 'error'  then v_out <> 'ok'
              when 'denied' then v_out in ('ok', '42501')
              else v_out = c.expect
            end;
    if v_ok then v_pass := v_pass + 1; else v_fail := v_fail + 1; end if;
    r := r || format(E'%s %s  [expected %s, got %s%s]\n',
           case when v_ok then 'PASS' else 'FAIL' end, c.name, c.expect, v_out,
           case when v_msg <> '' then ': ' || case when v_out = '22012' then 'assertion was false' else left(v_msg, 160) end else '' end);
  end loop;

  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);

  -- ------------------------------------------------------------------------------
  -- I. Exposure scan: what can a DISABLED account (still holding a valid access
  --    token) and an ANONYMOUS visitor read from every table in public?
  --    Phase 1 tables must stay within their allowance (FAIL otherwise).
  --    Other tables (e.g. subjects) are reported as WARN for manual review.
  -- ------------------------------------------------------------------------------
  update public.admin_profiles
     set status = 'disabled', status_detail = 'deactivated', status_reason = 'phase 1 exposure scan'
   where id = v_target;

  for v_tab in select pc.relname::text from pg_class pc
                where pc.relnamespace = 'public'::regnamespace and pc.relkind in ('r', 'p') order by 1 loop
    foreach v_who in array array['anon', 'disabled'] loop
      execute 'reset role';
      if v_who = 'anon' then
        perform set_config('request.jwt.claims', '{"role":"anon"}', true);
        execute 'set local role anon';
      else
        perform set_config('request.jwt.claims', json_build_object('sub', v_target, 'role', 'authenticated')::text, true);
        execute 'set local role authenticated';
      end if;
      begin
        execute format('select count(*) from public.%I', v_tab) into n;
      exception when others then
        n := -1; -- permission denied
      end;
      execute 'reset role';
      perform set_config('request.jwt.claims', '', true);

      v_allowed := case
        when v_tab = 'admin_profiles' and v_who = 'disabled' then 1 -- own row, needed for the "account disabled" screen
        when v_tab = 'system_settings' then (select count(*) from public.system_settings where is_public)
        else 0
      end;

      if n <= v_allowed then
        v_pass := v_pass + 1;
        r := r || format(E'PASS I %s can read %s from public.%s (allowed: %s)\n', v_who,
                         case when n = -1 then 'nothing (permission denied)' else n || ' row(s)' end, v_tab, v_allowed);
      elsif v_tab in ('admin_profiles', 'roles', 'permissions', 'role_permissions', 'audit_logs', 'system_settings') then
        v_fail := v_fail + 1;
        r := r || format(E'FAIL I %s can read %s row(s) from public.%s (allowed: %s)\n', v_who, n, v_tab, v_allowed);
      else
        v_warn := v_warn + 1;
        r := r || format(E'WARN I %s can read %s row(s) from public.%s (not a Phase 1 table: review its policies)\n', v_who, n, v_tab);
      end if;
    end loop;
  end loop;

  raise exception using message = format(E'PHASE 1 TEST REPORT — %s passed, %s failed, %s warnings (mode: %s). All changes rolled back.\n%s',
                                         v_pass, v_fail, v_warn, v_mode, r);
end;
$$;
