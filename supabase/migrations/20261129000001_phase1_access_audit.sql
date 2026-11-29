-- =============================================================================
-- LeadCode Admin — Phase 1: permissions, audit logging, account management
--
-- STATUS: FOR REVIEW (revision 3). Do not run until approved.
-- Run supabase/audit/01_phase1_precheck.sql first and review its output.
--
-- Preserves (not recreated, not altered):
--   * public.subjects (untouched)
--   * public.handle_new_admin() and its auth.users trigger
--   * public.is_active_super_admin(), public.guard_admin_profile_update() and its trigger
--   * policies admin_profiles_select_own, admin_profiles_select_super_admin
--
-- Changes to existing objects:
--   * public.admin_profiles: ADDS 7 columns (nullable or defaulted), 4 indexes,
--     2 triggers and 1 CHECK constraint. Existing columns and constraints untouched.
--   * BACKFILLS the new status_detail/status_reason columns on rows with
--     status = 'disabled' (needed by the new CHECK constraint; logged in audit_logs).
--     No existing role or status value is changed. Pending accounts that already
--     carry a role (e.g. lead_learner / pending) are allowed and left untouched.
--   * DROPS policy admin_profiles_update_super_admin, so every role/status change
--     goes through the audited functions below.
--   * LEAST PRIVILEGE on admin_profiles: PUBLIC and anon get nothing; authenticated
--     keeps SELECT only (rows still filtered by RLS). TRUNCATE, REFERENCES, TRIGGER
--     and MAINTAIN (PostgreSQL 17+) are removed because RLS does not govern them.
--     The signup trigger and the functions below run as the owner and are unaffected.
--   * Does NOT touch public.subjects (its use is still being established).
--
-- NOT in Phase 1: chapter-level isolation. chapter_head permissions are defined in
-- the matrix but grant access to nothing yet (no chapter tables exist). Phase 2 adds
-- chapter membership and chapter-scoped policies.
--
-- Assumes admin_profiles.role and .status are text columns with CHECK constraints.
-- Runs in one transaction: any error rolls everything back.
-- =============================================================================

begin;

-- =============================================================================
-- 0. Preconditions: the existing security objects must be present
-- =============================================================================

do $$
begin
  if to_regprocedure('public.is_active_super_admin()') is null
     or to_regprocedure('public.guard_admin_profile_update()') is null
     or to_regprocedure('public.handle_new_admin()') is null then
    raise exception 'Phase 1 aborted: expected functions is_active_super_admin(), guard_admin_profile_update() and handle_new_admin() are missing';
  end if;
  if not exists (select 1 from pg_trigger
                  where tgrelid = 'public.admin_profiles'::regclass
                    and tgfoid = 'public.guard_admin_profile_update()'::regprocedure
                    and tgenabled <> 'D') then
    raise exception 'Phase 1 aborted: the guard_admin_profile_update trigger is missing or disabled';
  end if;
end;
$$;

-- =============================================================================
-- 1. Fixed permission matrix (reference data, changed only by migrations)
-- =============================================================================

create table if not exists public.roles (
  role          text primary key,
  label         text not null,
  description   text not null,
  sort_order    integer not null,
  is_privileged boolean not null default false, -- grants account/system administration
  assignable    boolean not null default true   -- false for 'pending' (not a real role)
);

create table if not exists public.permissions (
  permission  text primary key check (permission ~ '^[a-z_]+\.[a-z_]+$'),
  module      text not null,
  description text not null
);

create table if not exists public.role_permissions (
  role       text not null references public.roles (role) on update cascade on delete cascade,
  permission text not null references public.permissions (permission) on update cascade on delete cascade,
  primary key (role, permission)
);

create index if not exists role_permissions_permission_idx on public.role_permissions (permission);

insert into public.roles (role, label, description, sort_order, is_privileged, assignable) values
  ('super_admin',          'Super Admin',          'Full access, including accounts, roles, settings and audit logs.', 1, true,  true),
  ('chapter_head',         'Chapter Head',         'Leads a chapter: members, events and attendance for that chapter.', 2, false, true),
  ('operations',           'Operations',           'Runs camps and events, registrations, attendance and announcements.', 3, false, true),
  ('finance',              'Finance',              'Views events and aggregated participation reports.',              4, false, true),
  ('curriculum_evaluator', 'Curriculum Evaluator', 'Creates, reviews, approves and publishes lessons.',                5, false, true),
  ('lead_learner',         'Lead Learner',         'Delivers sessions; can view content and draft lessons.',          6, false, true),
  ('pending',              'Pending',              'Registered but not yet approved. No dashboard access.',           7, false, false)
on conflict (role) do update
  set label = excluded.label, description = excluded.description, sort_order = excluded.sort_order,
      is_privileged = excluded.is_privileged, assignable = excluded.assignable;

insert into public.permissions (permission, module, description) values
  ('users.view',              'users',         'View admin accounts'),
  ('users.approve',           'users',         'Approve or reject pending registrations'),
  ('users.manage_roles',      'users',         'Assign and change roles'),
  ('users.manage_status',     'users',         'Deactivate, suspend and reactivate accounts'),
  ('users.edit',              'users',         'Edit other accounts'' profile details'),
  ('users.invite',            'users',         'Invite new accounts by email'),
  ('chapters.view',           'chapters',      'View chapters'),
  ('chapters.manage',         'chapters',      'Create, edit and archive chapters; assign chapter heads'),
  ('chapters.manage_members', 'chapters',      'Add and remove chapter members'),
  ('events.view',             'events',        'View camps and events'),
  ('events.manage',           'events',        'Create and edit camps and events'),
  ('events.publish',          'events',        'Publish and archive camps and events'),
  ('registrations.view',      'registrations', 'View individual participant registrations (child data)'),
  ('registrations.manage',    'registrations', 'Create and edit participant registrations'),
  ('attendance.manage',       'registrations', 'Record attendance'),
  ('lessons.view',            'lessons',       'View lessons'),
  ('lessons.create',          'lessons',       'Create lessons and submit them for review'),
  ('lessons.edit_any',        'lessons',       'Edit any lesson'),
  ('lessons.review',          'lessons',       'Review and approve lessons'),
  ('lessons.publish',         'lessons',       'Publish lessons'),
  ('lessons.archive',         'lessons',       'Archive and restore lessons'),
  ('announcements.manage',    'content',       'Create and publish public announcements'),
  ('reports.view',            'reports',       'View aggregated reports and statistics'),
  ('reports.export',          'reports',       'Export aggregated reports'),
  ('settings.view',           'system',        'View system settings'),
  ('settings.manage',         'system',        'Change system settings'),
  ('audit.view',              'system',        'View audit logs'),
  ('permissions.view',        'system',        'View the role permission matrix')
on conflict (permission) do update
  set module = excluded.module, description = excluded.description;

-- The matrix is defined entirely by this file: replace its contents on every run.
delete from public.role_permissions;

insert into public.role_permissions (role, permission)
select 'super_admin', permission from public.permissions;

-- chapter_head permissions will be limited to the head's own chapter in Phase 2.
insert into public.role_permissions (role, permission) values
  ('chapter_head', 'chapters.view'), ('chapter_head', 'chapters.manage_members'),
  ('chapter_head', 'events.view'), ('chapter_head', 'events.manage'),
  ('chapter_head', 'registrations.view'), ('chapter_head', 'registrations.manage'), ('chapter_head', 'attendance.manage'),
  ('chapter_head', 'lessons.view'), ('chapter_head', 'reports.view'), ('chapter_head', 'permissions.view'),

  ('operations', 'chapters.view'),
  ('operations', 'events.view'), ('operations', 'events.manage'), ('operations', 'events.publish'),
  ('operations', 'registrations.view'), ('operations', 'registrations.manage'), ('operations', 'attendance.manage'),
  ('operations', 'announcements.manage'), ('operations', 'reports.view'), ('operations', 'reports.export'),
  ('operations', 'permissions.view'),

  -- Finance sees aggregated reports only, never child-level registration records.
  ('finance', 'chapters.view'), ('finance', 'events.view'),
  ('finance', 'reports.view'), ('finance', 'reports.export'), ('finance', 'permissions.view'),

  ('curriculum_evaluator', 'chapters.view'), ('curriculum_evaluator', 'events.view'),
  ('curriculum_evaluator', 'lessons.view'), ('curriculum_evaluator', 'lessons.create'),
  ('curriculum_evaluator', 'lessons.edit_any'), ('curriculum_evaluator', 'lessons.review'),
  ('curriculum_evaluator', 'lessons.publish'), ('curriculum_evaluator', 'lessons.archive'),
  ('curriculum_evaluator', 'reports.view'), ('curriculum_evaluator', 'permissions.view'),

  ('lead_learner', 'chapters.view'), ('lead_learner', 'events.view'),
  ('lead_learner', 'lessons.view'), ('lead_learner', 'lessons.create'), ('lead_learner', 'permissions.view');
  -- 'pending' has no permissions.

-- =============================================================================
-- 2. Permission helpers
-- =============================================================================

-- Core check for any user id. Internal + service role only (the Edge Function
-- uses it to authorize the verified caller).
create or replace function public.has_permission_for(p_user_id uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_profiles ap
    join public.role_permissions rp on rp.role = ap.role::text
    where ap.id = p_user_id
      and ap.status::text = 'active'
      and rp.permission = p_permission
  );
$$;

-- The caller's permission check, used by RLS policies and functions.
create or replace function public.has_permission(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_permission_for(auth.uid(), p_permission);
$$;

-- True when the caller is an active, approved admin of any role.
create or replace function public.is_active_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_profiles ap
    where ap.id = auth.uid() and ap.status::text = 'active' and ap.role::text <> 'pending'
  );
$$;

-- The caller's role, status and effective permissions (empty unless active). Used by the UI.
create or replace function public.my_access()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'user_id', ap.id,
    'role', ap.role,
    'status', ap.status,
    'permissions', coalesce(
      (select jsonb_agg(rp.permission order by rp.permission)
         from public.role_permissions rp
        where rp.role = ap.role::text and ap.status::text = 'active'),
      '[]'::jsonb)
  )
  from public.admin_profiles ap
  where ap.id = auth.uid();
$$;

-- Internal: raise unless the caller has the permission; returns the caller's id.
create or replace function public.require_permission(p_permission text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if not public.has_permission_for(v_uid, p_permission) then
    raise exception 'You do not have permission to do this (%)', p_permission using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

-- =============================================================================
-- 3. Audit log (append-only)
-- =============================================================================

create table if not exists public.audit_logs (
  id          bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_id    uuid,          -- no FK on purpose: history must survive account deletion
  actor_email text,          -- snapshot of the acting admin's email at the time
  action      text not null check (char_length(action) between 1 and 100),
  entity_type text not null check (char_length(entity_type) between 1 and 100),
  entity_id   text,
  summary     text check (char_length(summary) <= 500),
  reason      text check (char_length(reason) <= 1000),
  old_values  jsonb,
  new_values  jsonb,
  metadata    jsonb not null default '{}'::jsonb
);

create index if not exists audit_logs_occurred_at_idx on public.audit_logs (occurred_at desc);
create index if not exists audit_logs_entity_idx      on public.audit_logs (entity_type, entity_id, occurred_at desc);
create index if not exists audit_logs_actor_idx       on public.audit_logs (actor_id, occurred_at desc);
create index if not exists audit_logs_action_idx      on public.audit_logs (action, occurred_at desc);

-- Append-only. The single exception is purge_audit_logs() (retention), which sets a
-- transaction-local flag that browser clients have no way to set.
create or replace function public.prevent_audit_log_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and current_setting('leadcode.audit_purge', true) = 'on' then
    return old;
  end if;
  raise exception 'audit_logs is append-only' using errcode = '42501';
end;
$$;

drop trigger if exists audit_logs_append_only on public.audit_logs;
create trigger audit_logs_append_only
  before update or delete on public.audit_logs
  for each row execute function public.prevent_audit_log_changes();

drop trigger if exists audit_logs_no_truncate on public.audit_logs;
create trigger audit_logs_no_truncate
  before truncate on public.audit_logs
  for each statement execute function public.prevent_audit_log_changes();

-- Writes one audit row. Not callable by browser clients (see grants).
-- Actor = the JWT user when present, otherwise p_actor_id (passed only by trusted
-- server code: service-role functions and the admin-users Edge Function).
create or replace function public.write_audit_log(
  p_action      text,
  p_entity_type text,
  p_entity_id   text,
  p_summary     text  default null,
  p_reason      text  default null,
  p_old_values  jsonb default null,
  p_new_values  jsonb default null,
  p_metadata    jsonb default '{}'::jsonb,
  p_actor_id    uuid  default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := coalesce(auth.uid(), p_actor_id);
  v_email text;
  v_id    bigint;
begin
  select ap.email into v_email from public.admin_profiles ap where ap.id = v_actor;
  insert into public.audit_logs
    (actor_id, actor_email, action, entity_type, entity_id, summary, reason, old_values, new_values, metadata)
  values
    (v_actor, v_email, p_action, p_entity_type, p_entity_id,
     left(p_summary, 500), left(p_reason, 1000), p_old_values, p_new_values, coalesce(p_metadata, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;

-- Internal: label the audited row changes that follow in this transaction.
-- p_actor_id is used only when there is no JWT user (service-role functions).
-- Callers reset it with set_audit_context(null, null, null) after their update.
create or replace function public.set_audit_context(p_action text, p_reason text, p_actor_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('leadcode.audit_action', coalesce(p_action, ''), true);
  perform set_config('leadcode.audit_reason', coalesce(p_reason, ''), true);
  perform set_config('leadcode.audit_actor', coalesce(p_actor_id::text, ''), true);
end;
$$;

-- Generic row-change audit trigger.
--   TG_ARGV[0] = entity type, TG_ARGV[1] = id column,
--   TG_ARGV[2] = optional comma-separated column allow-list for INSERT/DELETE
--                snapshots (data minimisation). UPDATEs log only changed columns.
-- Changes made in the SQL Editor are logged too (actor = null = "system").
create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity text   := tg_argv[0];
  v_id_col text   := tg_argv[1];
  v_keep   text[] := case when tg_nargs > 2 and tg_argv[2] <> '' then string_to_array(tg_argv[2], ',') end;
  v_action text   := nullif(current_setting('leadcode.audit_action', true), '');
  v_reason text   := nullif(current_setting('leadcode.audit_reason', true), '');
  v_actor  uuid   := nullif(current_setting('leadcode.audit_actor', true), '')::uuid;
  v_row    jsonb;
  v_old    jsonb;
  v_new    jsonb;
begin
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(n.key, n.value), jsonb_object_agg(n.key, to_jsonb(old) -> n.key)
      into v_new, v_old
      from jsonb_each(to_jsonb(new)) n
     where n.key <> 'updated_at'
       and (to_jsonb(old) -> n.key) is distinct from n.value;

    if v_new is not null then
      -- No exception handler: if the audit row cannot be written, the change is rolled back.
      perform public.write_audit_log(coalesce(v_action, v_entity || '.updated'), v_entity,
                                     to_jsonb(new) ->> v_id_col, null, v_reason, v_old, v_new,
                                     '{}'::jsonb, v_actor);
    end if;
    return new;
  end if;

  v_row := case tg_op when 'INSERT' then to_jsonb(new) else to_jsonb(old) end;
  if v_keep is not null then
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_row
      from jsonb_each(v_row) e where e.key = any (v_keep);
  end if;

  if tg_op = 'INSERT' then
    begin
      perform public.write_audit_log(coalesce(v_action, v_entity || '.created'), v_entity,
                                     to_jsonb(new) ->> v_id_col, null, v_reason, null, v_row,
                                     '{}'::jsonb, v_actor);
    exception when others then
      -- Never block a sign-up because of logging; surface it in the Postgres logs instead.
      raise warning 'audit_row_change: could not log insert on %: %', tg_table_name, sqlerrm;
    end;
    return new;
  end if;

  -- DELETE
  perform public.write_audit_log(coalesce(v_action, v_entity || '.deleted'), v_entity,
                                 to_jsonb(old) ->> v_id_col, null, v_reason, v_row, null,
                                 '{}'::jsonb, v_actor);
  return old;
end;
$$;

-- Retention: delete audit rows older than the given age (minimum 365 days).
-- SQL Editor only (no grants to any API role). Writes an audit row about itself.
create or replace function public.purge_audit_logs(p_older_than interval)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count bigint;
begin
  if p_older_than is null or p_older_than < interval '365 days' then
    raise exception 'Audit logs must be kept for at least 365 days' using errcode = '22023';
  end if;
  perform set_config('leadcode.audit_purge', 'on', true);
  delete from public.audit_logs where occurred_at < now() - p_older_than;
  get diagnostics v_count = row_count;
  perform set_config('leadcode.audit_purge', '', true);
  perform public.write_audit_log('audit.purged', 'audit_log', null,
    format('Purged %s audit rows older than %s', v_count, p_older_than), null, null, null,
    jsonb_build_object('older_than', p_older_than::text, 'rows', v_count));
  return v_count;
end;
$$;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- =============================================================================
-- 4. admin_profiles: approval tracking, consistency, audit
-- =============================================================================

alter table public.admin_profiles
  add column if not exists status_detail text
    constraint admin_profiles_status_detail_check
    check (status_detail in ('rejected', 'deactivated', 'suspended')),
  add column if not exists status_reason text
    constraint admin_profiles_status_reason_length check (char_length(status_reason) <= 500),
  add column if not exists status_changed_at timestamptz,
  add column if not exists status_changed_by uuid references public.admin_profiles (id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by uuid references public.admin_profiles (id) on delete set null,
  add column if not exists updated_at timestamptz not null default now();

comment on column public.admin_profiles.status_detail is 'Why status = disabled: rejected | deactivated | suspended. Null otherwise.';
comment on column public.admin_profiles.status_reason is 'Reason given by the admin for the last status change.';

create index if not exists admin_profiles_status_idx      on public.admin_profiles (status);
create index if not exists admin_profiles_role_idx        on public.admin_profiles (role);
create index if not exists admin_profiles_created_at_idx  on public.admin_profiles (created_at desc);
create index if not exists admin_profiles_email_lower_idx on public.admin_profiles (lower(email));

drop trigger if exists admin_profiles_set_updated_at on public.admin_profiles;
create trigger admin_profiles_set_updated_at
  before update on public.admin_profiles
  for each row execute function public.set_updated_at();

-- INSERT/DELETE snapshots keep only role and status: no names or emails of
-- registrants are copied into the audit log.
drop trigger if exists admin_profiles_audit on public.admin_profiles;
create trigger admin_profiles_audit
  after insert or update or delete on public.admin_profiles
  for each row execute function public.audit_row_change('admin_profile', 'id', 'role,status');

-- Backfill: rows already disabled before Phase 1 get a status_detail (logged as "system").
-- Never-approved accounts (role still 'pending') become 'rejected' so they can still be
-- approved later; accounts that had a real role become 'deactivated' (reactivatable).
-- Only the two new columns are written; role and status are not changed.
select public.set_audit_context('account.status_detail_backfilled', 'Phase 1 migration: disabled before status tracking existed', null);
update public.admin_profiles
   set status_detail = case when role::text = 'pending' then 'rejected' else 'deactivated' end,
       status_reason = coalesce(status_reason, 'Disabled before Phase 1 (original reason not recorded)')
 where status::text = 'disabled' and status_detail is null;
select public.set_audit_context(null, null, null);

-- Abort only on the one combination that would be unsafe: an ACTIVE account with no
-- real role. A PENDING account may already carry a role (for example one assigned
-- before approval existed); that role grants nothing until the account is approved,
-- because every permission check also requires status = 'active'.
do $$
declare
  v_bad_active integer;
begin
  select count(*) into v_bad_active
    from public.admin_profiles
   where status::text = 'active' and role::text = 'pending';
  if v_bad_active > 0 then
    raise exception 'Phase 1 aborted: % active account(s) have the pending role. Review them with supabase/audit/01_phase1_precheck.sql.',
      v_bad_active;
  end if;
end;
$$;

-- Valid combinations:
--   pending  → any role (pre-assigned or 'pending'), no status_detail; grants nothing
--   active   → a real role (not 'pending'), no status_detail
--   disabled → status_detail required (rejected | deactivated | suspended)
--   any other status → rejected (fail closed; the existing status CHECK already
--                      limits status to these three values)
alter table public.admin_profiles drop constraint if exists admin_profiles_status_consistency;
alter table public.admin_profiles add constraint admin_profiles_status_consistency check (
  case status::text
    when 'pending'  then status_detail is null
    when 'active'   then role::text <> 'pending' and status_detail is null
    when 'disabled' then status_detail is not null
    else false
  end
);

-- All profile changes now go through the functions in section 6.
drop policy if exists "admin_profiles_update_super_admin" on public.admin_profiles;

-- Least-privilege table privileges (RLS still filters every row):
--   PUBLIC / anon : nothing   (visitors never read profiles; sign-up goes through Supabase Auth)
--   authenticated : SELECT    (own row; Super Admins see all — decided by the two SELECT policies)
--   service_role  : unchanged (server-side only)
-- TRUNCATE, REFERENCES, TRIGGER and MAINTAIN (17+) are not governed by RLS, so they
-- are removed from the API roles explicitly. The signup trigger and the functions in
-- section 6 run as the table owner and are unaffected.
revoke all on public.admin_profiles from public;
revoke all on public.admin_profiles from anon;
revoke insert, update, delete, truncate, references, trigger on public.admin_profiles from authenticated;
grant select on public.admin_profiles to authenticated;
do $$
begin
  if current_setting('server_version_num')::int >= 170000 then
    execute 'revoke maintain on public.admin_profiles from public, anon, authenticated';
  end if;
end;
$$;

-- =============================================================================
-- 5. System settings
-- =============================================================================

create table if not exists public.system_settings (
  key         text primary key check (key ~ '^[a-z][a-z0-9_]{1,62}$'),
  value       jsonb not null,
  value_type  text not null check (value_type in ('boolean', 'text', 'integer')),
  category    text not null,
  label       text not null,
  description text not null default '',
  is_public   boolean not null default false, -- readable by the public website / logged-out visitors
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);

insert into public.system_settings (key, value, value_type, category, label, description, is_public) values
  ('organization_name', '"DEVCON Kids"'::jsonb, 'text', 'general', 'Organization name',
   'Shown in the dashboard and available to the public website.', true),
  ('support_email', '""'::jsonb, 'text', 'general', 'Support email',
   'Public contact address. Empty until set.', true),
  ('enable_ai_deck_drafting', 'false'::jsonb, 'boolean', 'lessons', 'Enable AI Deck Drafting',
   'Allow generating a first-draft slide deck from a lesson outline (enforced when the Lessons module ships).', false),
  ('allow_interactive_html_export', 'false'::jsonb, 'boolean', 'lessons', 'Allow Interactive HTML Export',
   'Let lessons be exported as standalone interactive HTML pages (enforced when the Lessons module ships).', false)
on conflict (key) do nothing; -- never overwrite values an admin has changed

drop trigger if exists system_settings_set_updated_at on public.system_settings;
create trigger system_settings_set_updated_at
  before update on public.system_settings
  for each row execute function public.set_updated_at();

drop trigger if exists system_settings_audit on public.system_settings;
create trigger system_settings_audit
  after insert or update or delete on public.system_settings
  for each row execute function public.audit_row_change('system_setting', 'key');

-- =============================================================================
-- 6. Account management functions (server-side authorization)
--    Every function: SECURITY DEFINER, empty search_path, permission check first,
--    never acts on the caller's own account, row locked, change audited by trigger.
--    The existing guard trigger still runs on every update as a second layer.
-- =============================================================================

-- Approve a pending (or rejected) registration and assign its role.
-- The approver must always state the role explicitly (p_role). A role already on
-- the account is never accepted implicitly: it may have been set before approval
-- existed, or by a path the approver cannot vouch for.
-- Requires a confirmed email address in Supabase Auth.
create or replace function public.admin_approve_account(p_user_id uuid, p_role text, p_note text default null)
returns public.admin_profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := public.require_permission('users.approve');
  v_target public.admin_profiles;
  v_result public.admin_profiles;
begin
  if p_user_id = v_actor then
    raise exception 'You cannot approve your own account' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_role, '')), '') is null then
    raise exception 'Choose the role for this account' using errcode = '22023';
  end if;
  if not exists (select 1 from public.roles r where r.role = p_role and r.assignable) then
    raise exception 'Invalid role: %', p_role using errcode = '22023';
  end if;
  if (select r.is_privileged from public.roles r where r.role = p_role)
     and not public.has_permission_for(v_actor, 'users.manage_roles') then
    raise exception 'You cannot assign the % role', p_role using errcode = '42501';
  end if;
  if char_length(p_note) > 500 then
    raise exception 'Note is too long (max 500 characters)' using errcode = '22023';
  end if;

  select * into v_target from public.admin_profiles where id = p_user_id for update;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  -- Pending registrations, and registrations that were rejected (whatever role they carry).
  if not (v_target.status::text = 'pending'
          or (v_target.status::text = 'disabled' and v_target.status_detail = 'rejected')) then
    raise exception 'Only pending or rejected accounts can be approved (current status: %)', v_target.status
      using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id and u.email_confirmed_at is not null) then
    raise exception 'This account has not confirmed its email address yet' using errcode = '22023';
  end if;

  perform public.set_audit_context('account.approved', p_note);
  update public.admin_profiles
     set role = p_role, status = 'active', status_detail = null,
         status_reason = nullif(btrim(p_note), ''),
         status_changed_at = now(), status_changed_by = v_actor,
         approved_at = now(), approved_by = v_actor
   where id = p_user_id
  returning * into v_result;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- Reject a pending registration: disabled + reason, profile kept.
create or replace function public.admin_reject_account(p_user_id uuid, p_reason text)
returns public.admin_profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := public.require_permission('users.approve');
  v_reason text := btrim(coalesce(p_reason, ''));
  v_target public.admin_profiles;
  v_result public.admin_profiles;
begin
  if p_user_id = v_actor then
    raise exception 'You cannot reject your own account' using errcode = '42501';
  end if;
  if char_length(v_reason) not between 3 and 500 then
    raise exception 'A reason (3–500 characters) is required to reject a registration' using errcode = '22023';
  end if;

  select * into v_target from public.admin_profiles where id = p_user_id for update;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  if v_target.status::text <> 'pending' then
    raise exception 'Only pending registrations can be rejected (current status: %)', v_target.status
      using errcode = '22023';
  end if;

  perform public.set_audit_context('account.rejected', v_reason);
  update public.admin_profiles
     set status = 'disabled', status_detail = 'rejected', status_reason = v_reason,
         status_changed_at = now(), status_changed_by = v_actor
   where id = p_user_id
  returning * into v_result;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- Change the role of an approved account.
create or replace function public.admin_set_role(p_user_id uuid, p_role text, p_reason text default null)
returns public.admin_profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := public.require_permission('users.manage_roles');
  v_target public.admin_profiles;
  v_result public.admin_profiles;
begin
  if p_user_id = v_actor then
    raise exception 'You cannot change your own role' using errcode = '42501';
  end if;
  if not exists (select 1 from public.roles r where r.role = p_role and r.assignable) then
    raise exception 'Invalid role: %', p_role using errcode = '22023';
  end if;
  if char_length(p_reason) > 500 then
    raise exception 'Reason is too long (max 500 characters)' using errcode = '22023';
  end if;

  select * into v_target from public.admin_profiles where id = p_user_id for update;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  -- No role changes before approval: the role is chosen when the account is approved.
  if v_target.status::text = 'pending' or v_target.role::text = 'pending'
     or (v_target.status::text = 'disabled' and v_target.status_detail = 'rejected') then
    raise exception 'This account has not been approved. Choose its role when approving it.' using errcode = '22023';
  end if;
  if v_target.role::text = p_role then
    return v_target; -- nothing to change, nothing to log
  end if;

  perform public.set_audit_context('account.role_changed', p_reason);
  update public.admin_profiles set role = p_role where id = p_user_id
  returning * into v_result;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- Browser-callable: deactivate an active account, or reactivate a DEACTIVATED one.
-- Suspension (and lifting a suspension) is NOT available here: it must also block
-- the account in Supabase Auth, so it only exists in service_suspension_change(),
-- which only the admin-users Edge Function can call.
create or replace function public.admin_set_account_status(p_user_id uuid, p_action text, p_reason text default null)
returns public.admin_profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := public.require_permission('users.manage_status');
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_target public.admin_profiles;
  v_result public.admin_profiles;
begin
  if p_user_id = v_actor then
    raise exception 'You cannot change your own account status' using errcode = '42501';
  end if;
  if p_action not in ('deactivate', 'reactivate') then
    raise exception 'Invalid action: %. Suspension is only available through the admin-users server function.', p_action
      using errcode = '22023';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Reason is too long (max 500 characters)' using errcode = '22023';
  end if;

  select * into v_target from public.admin_profiles where id = p_user_id for update;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;

  if p_action = 'deactivate' then
    if v_target.status::text <> 'active' then
      raise exception 'Only active accounts can be deactivated (current status: %)', v_target.status
        using errcode = '22023';
    end if;
    if v_reason is null or char_length(v_reason) < 3 then
      raise exception 'A reason (at least 3 characters) is required' using errcode = '22023';
    end if;
    perform public.set_audit_context('account.deactivated', v_reason);
    update public.admin_profiles
       set status = 'disabled', status_detail = 'deactivated',
           status_reason = v_reason, status_changed_at = now(), status_changed_by = v_actor
     where id = p_user_id
    returning * into v_result;
  else
    if not (v_target.status::text = 'disabled' and v_target.status_detail = 'deactivated') then
      raise exception 'Only deactivated accounts can be reactivated here (suspended accounts must be reinstated through the admin-users server function; pending or rejected accounts must be approved).'
        using errcode = '22023';
    end if;
    if v_target.role::text = 'pending' then
      raise exception 'This account has no role. Approve it instead.' using errcode = '22023';
    end if;
    perform public.set_audit_context('account.reactivated', v_reason);
    update public.admin_profiles
       set status = 'active', status_detail = null, status_reason = v_reason,
           status_changed_at = now(), status_changed_by = v_actor
     where id = p_user_id
    returning * into v_result;
  end if;

  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- SERVICE ROLE ONLY (the admin-users Edge Function). Suspends or reinstates an account.
-- The Edge Function verifies the caller's JWT and passes the caller as p_actor_id;
-- this function re-checks that actor's permission in the database.
--   p_validate_only = true  → run every check, change nothing (called before the Auth step)
--   p_validate_only = false → re-check under a row lock and apply (called after the Auth step)
create or replace function public.service_suspension_change(
  p_actor_id      uuid,
  p_user_id       uuid,
  p_action        text,
  p_reason        text    default null,
  p_validate_only boolean default false
)
returns public.admin_profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_target public.admin_profiles;
  v_result public.admin_profiles;
begin
  if p_actor_id is null or not public.has_permission_for(p_actor_id, 'users.manage_status') then
    raise exception 'You do not have permission to do this (users.manage_status)' using errcode = '42501';
  end if;
  if p_actor_id = p_user_id then
    raise exception 'You cannot change your own account status' using errcode = '42501';
  end if;
  if p_action not in ('suspend', 'unsuspend') then
    raise exception 'Invalid action: %', p_action using errcode = '22023';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Reason is too long (max 500 characters)' using errcode = '22023';
  end if;

  select * into v_target from public.admin_profiles where id = p_user_id for update;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;

  if p_action = 'suspend' then
    if v_target.status::text <> 'active' then
      raise exception 'Only active accounts can be suspended (current status: %)', v_target.status
        using errcode = '22023';
    end if;
    if v_reason is null or char_length(v_reason) < 3 then
      raise exception 'A reason (at least 3 characters) is required' using errcode = '22023';
    end if;
  else
    if not (v_target.status::text = 'disabled' and v_target.status_detail = 'suspended') then
      raise exception 'Only suspended accounts can be reinstated (current status: %)', v_target.status
        using errcode = '22023';
    end if;
  end if;

  if p_validate_only then
    return v_target;
  end if;

  if p_action = 'suspend' then
    perform public.set_audit_context('account.suspended', v_reason, p_actor_id);
    update public.admin_profiles
       set status = 'disabled', status_detail = 'suspended',
           status_reason = v_reason, status_changed_at = now(), status_changed_by = p_actor_id
     where id = p_user_id
    returning * into v_result;
  else
    perform public.set_audit_context('account.unsuspended', v_reason, p_actor_id);
    update public.admin_profiles
       set status = 'active', status_detail = null,
           status_reason = v_reason, status_changed_at = now(), status_changed_by = p_actor_id
     where id = p_user_id
    returning * into v_result;
  end if;

  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- Read-only reconciliation report: accounts whose Supabase Auth block disagrees with
-- admin_profiles (e.g. the Edge Function was interrupted between its Auth and DB steps).
-- Re-running the suspend/unsuspend action through the Edge Function repairs a row.
create or replace function public.admin_list_suspension_mismatches()
returns table (user_id uuid, email text, status text, status_detail text, banned_until timestamptz, issue text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.require_permission('users.manage_status');
  return query
    select ap.id, ap.email, ap.status::text, ap.status_detail, u.banned_until,
           case when ap.status_detail = 'suspended'
                then 'Suspended in the database but not blocked in Supabase Auth'
                else 'Blocked in Supabase Auth but not suspended in the database'
           end
      from public.admin_profiles ap
      join auth.users u on u.id = ap.id
     where (ap.status_detail = 'suspended' and (u.banned_until is null or u.banned_until <= now()))
        or (ap.status_detail is distinct from 'suspended' and u.banned_until > now());
end;
$$;

-- Edit another account's display name.
create or replace function public.admin_update_profile(p_user_id uuid, p_full_name text)
returns public.admin_profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := public.require_permission('users.edit');
  v_name   text := btrim(coalesce(p_full_name, ''));
  v_result public.admin_profiles;
begin
  if char_length(v_name) not between 1 and 120 then
    raise exception 'Full name must be 1–120 characters' using errcode = '22023';
  end if;
  perform public.set_audit_context('account.profile_edited', null);
  update public.admin_profiles set full_name = v_name where id = p_user_id
  returning * into v_result;
  perform public.set_audit_context(null, null, null);
  if v_result.id is null then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  return v_result;
end;
$$;

-- Any signed-in user may edit their own display name (never role or status).
create or replace function public.update_own_profile(p_full_name text)
returns public.admin_profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_name   text := btrim(coalesce(p_full_name, ''));
  v_result public.admin_profiles;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if char_length(v_name) not between 1 and 120 then
    raise exception 'Full name must be 1–120 characters' using errcode = '22023';
  end if;
  perform public.set_audit_context('account.own_profile_edited', null);
  update public.admin_profiles set full_name = v_name where id = v_uid
  returning * into v_result;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- Change one system setting, validating its type.
create or replace function public.admin_update_setting(p_key text, p_value jsonb)
returns public.system_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor   uuid := public.require_permission('settings.manage');
  v_setting public.system_settings;
  v_result  public.system_settings;
begin
  select * into v_setting from public.system_settings where key = p_key for update;
  if not found then
    raise exception 'Unknown setting: %', p_key using errcode = 'P0002';
  end if;

  if v_setting.value_type = 'boolean' and jsonb_typeof(p_value) <> 'boolean'
     or v_setting.value_type = 'text' and (jsonb_typeof(p_value) <> 'string' or char_length(p_value #>> '{}') > 500)
     or v_setting.value_type = 'integer' and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}') !~ '^-?\d+$') then
    raise exception 'Invalid value for % (expected %)', p_key, v_setting.value_type using errcode = '22023';
  end if;

  perform public.set_audit_context('setting.updated', null);
  update public.system_settings set value = p_value, updated_by = v_actor where key = p_key
  returning * into v_result;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- =============================================================================
-- 7. Row Level Security and table privileges for the new tables
-- =============================================================================

alter table public.roles            enable row level security;
alter table public.permissions      enable row level security;
alter table public.role_permissions enable row level security;
alter table public.audit_logs       enable row level security;
alter table public.system_settings  enable row level security;

-- Least privilege on top of RLS: clients may only SELECT; writes happen via functions.
revoke all on public.roles, public.permissions, public.role_permissions,
              public.audit_logs, public.system_settings from anon, authenticated;
grant select on public.roles, public.permissions, public.role_permissions,
               public.audit_logs, public.system_settings to authenticated;
grant select on public.system_settings to anon;

drop policy if exists "roles_select_active_admin" on public.roles;
create policy "roles_select_active_admin" on public.roles
  for select to authenticated using (public.is_active_admin());

drop policy if exists "permissions_select_active_admin" on public.permissions;
create policy "permissions_select_active_admin" on public.permissions
  for select to authenticated using (public.is_active_admin());

drop policy if exists "role_permissions_select_active_admin" on public.role_permissions;
create policy "role_permissions_select_active_admin" on public.role_permissions
  for select to authenticated using (public.is_active_admin());

drop policy if exists "audit_logs_select_permitted" on public.audit_logs;
create policy "audit_logs_select_permitted" on public.audit_logs
  for select to authenticated using (public.has_permission('audit.view'));

drop policy if exists "system_settings_select_public" on public.system_settings;
create policy "system_settings_select_public" on public.system_settings
  for select to anon, authenticated using (is_public);

drop policy if exists "system_settings_select_permitted" on public.system_settings;
create policy "system_settings_select_permitted" on public.system_settings
  for select to authenticated using (public.has_permission('settings.view'));

-- =============================================================================
-- 8. Function privileges
--    Supabase grants EXECUTE on new functions to anon/authenticated/service_role
--    by default, so every grant is set explicitly.
-- =============================================================================

-- Callable by signed-in users (each checks permissions itself).
revoke all on function public.has_permission(text)                         from public, anon;
revoke all on function public.is_active_admin()                            from public, anon;
revoke all on function public.my_access()                                  from public, anon;
revoke all on function public.admin_approve_account(uuid, text, text)      from public, anon;
revoke all on function public.admin_reject_account(uuid, text)             from public, anon;
revoke all on function public.admin_set_role(uuid, text, text)             from public, anon;
revoke all on function public.admin_set_account_status(uuid, text, text)   from public, anon;
revoke all on function public.admin_update_profile(uuid, text)             from public, anon;
revoke all on function public.update_own_profile(text)                     from public, anon;
revoke all on function public.admin_update_setting(text, jsonb)            from public, anon;
revoke all on function public.admin_list_suspension_mismatches()           from public, anon;

grant execute on function public.admin_list_suspension_mismatches()         to authenticated;
grant execute on function public.has_permission(text)                       to authenticated;
grant execute on function public.is_active_admin()                          to authenticated;
grant execute on function public.my_access()                                to authenticated;
grant execute on function public.admin_approve_account(uuid, text, text)    to authenticated;
grant execute on function public.admin_reject_account(uuid, text)           to authenticated;
grant execute on function public.admin_set_role(uuid, text, text)           to authenticated;
grant execute on function public.admin_set_account_status(uuid, text, text) to authenticated;
grant execute on function public.admin_update_profile(uuid, text)           to authenticated;
grant execute on function public.update_own_profile(text)                   to authenticated;
grant execute on function public.admin_update_setting(text, jsonb)          to authenticated;

-- Service role only (the admin-users Edge Function). Never the browser.
revoke all on function public.has_permission_for(uuid, text)                                 from public, anon, authenticated;
revoke all on function public.service_suspension_change(uuid, uuid, text, text, boolean)    from public, anon, authenticated;
revoke all on function public.write_audit_log(text, text, text, text, text, jsonb, jsonb, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.has_permission_for(uuid, text)                              to service_role;
grant execute on function public.service_suspension_change(uuid, uuid, text, text, boolean) to service_role;
grant execute on function public.write_audit_log(text, text, text, text, text, jsonb, jsonb, jsonb, uuid)
  to service_role;

-- Internal only: no API role may call these.
revoke all on function public.require_permission(text)            from public, anon, authenticated, service_role;
revoke all on function public.set_audit_context(text, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.audit_row_change()                  from public, anon, authenticated, service_role;
revoke all on function public.prevent_audit_log_changes()         from public, anon, authenticated, service_role;
revoke all on function public.set_updated_at()                    from public, anon, authenticated, service_role;
-- Retention purge: SQL Editor (database owner) only.
revoke all on function public.purge_audit_logs(interval)          from public, anon, authenticated, service_role;

commit;
