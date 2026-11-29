-- =============================================================================
-- LeadCode Admin — Phase 2.1: chapters, membership, chapter-level isolation
--
-- STATUS: FOR REVIEW. Requires Phase 1 (20261129000001_phase1_access_audit.sql).
-- Additive only: new tables, functions, policies, one column on public.roles and
-- one trigger on public.admin_profiles. No existing data is modified except the
-- new roles.scope column being filled in.
--
-- Chapter-level isolation model
--   * roles.scope = 'global'  → super_admin, operations, finance, curriculum_evaluator
--                  'chapter' → chapter_head, lead_learner
--   * A global-scope user with permission P may act on every chapter.
--   * A chapter_head may act only on the chapter they head (chapters.head_id).
--   * A lead_learner may act only on chapters they are a member of.
--   * Enforced by has_chapter_permission() inside RLS policies and RPCs.
-- =============================================================================

begin;

do $$
begin
  if to_regprocedure('public.has_permission_for(uuid, text)') is null
     or to_regclass('public.audit_logs') is null
     or to_regclass('public.roles') is null then
    raise exception 'Apply supabase/migrations/20261129000001_phase1_access_audit.sql first';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Migration registry (read by System Settings → System status)
-- -----------------------------------------------------------------------------
create table if not exists public.app_migrations (
  version    text primary key,
  name       text not null,
  applied_at timestamptz not null default now()
);
alter table public.app_migrations enable row level security;
revoke all on public.app_migrations from anon, authenticated;
grant select on public.app_migrations to authenticated;
drop policy if exists "app_migrations_select" on public.app_migrations;
create policy "app_migrations_select" on public.app_migrations
  for select to authenticated using (public.has_permission('settings.view'));

insert into public.app_migrations (version, name) values
  ('20261129000001', 'phase1_access_audit'),
  ('20261130000001', 'chapters')
on conflict (version) do nothing;

-- -----------------------------------------------------------------------------
-- Role scope
-- -----------------------------------------------------------------------------
alter table public.roles
  add column if not exists scope text not null default 'global'
    constraint roles_scope_check check (scope in ('global', 'chapter'));
update public.roles
   set scope = case when role in ('chapter_head', 'lead_learner') then 'chapter' else 'global' end;

-- -----------------------------------------------------------------------------
-- Shared helpers
-- -----------------------------------------------------------------------------
create or replace function public.slugify(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(trim(both '-' from regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9]+', '-', 'g')), '');
$$;

create or replace function public.try_uuid(p_text text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return p_text::uuid;
exception when others then
  return null;
end;
$$;

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table if not exists public.chapters (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(btrim(name)) between 2 and 120),
  slug          text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description   text not null default '' check (char_length(description) <= 2000),
  location      text not null default '' check (char_length(location) <= 200),
  contact_email text check (contact_email is null or contact_email ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  contact_phone text check (contact_phone is null or contact_phone ~ '^[0-9+() -]{6,30}$'),
  status        text not null default 'active' check (status in ('active', 'archived')),
  is_public     boolean not null default true, -- listed on the public website when active
  head_id       uuid references public.admin_profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  created_by    uuid,
  updated_at    timestamptz not null default now(),
  archived_at   timestamptz
);

create unique index if not exists chapters_name_lower_key on public.chapters (lower(btrim(name)));
-- A chapter head leads at most one active chapter.
create unique index if not exists chapters_one_active_chapter_per_head
  on public.chapters (head_id) where head_id is not null and status = 'active';
create index if not exists chapters_status_idx on public.chapters (status);

create table if not exists public.chapter_members (
  chapter_id uuid not null references public.chapters (id) on delete cascade,
  user_id    uuid not null references public.admin_profiles (id) on delete cascade,
  added_at   timestamptz not null default now(),
  added_by   uuid,
  primary key (chapter_id, user_id)
);
create index if not exists chapter_members_user_idx on public.chapter_members (user_id);

drop trigger if exists chapters_set_updated_at on public.chapters;
create trigger chapters_set_updated_at before update on public.chapters
  for each row execute function public.set_updated_at();

drop trigger if exists chapters_audit on public.chapters;
create trigger chapters_audit after insert or update or delete on public.chapters
  for each row execute function public.audit_row_change('chapter', 'id');

drop trigger if exists chapter_members_audit on public.chapter_members;
create trigger chapter_members_audit after insert or update or delete on public.chapter_members
  for each row execute function public.audit_row_change('chapter_member', 'chapter_id');

-- -----------------------------------------------------------------------------
-- Chapter-scoped permission helpers
-- -----------------------------------------------------------------------------

-- Chapters a user may act in, by their role:
--   chapter_head → the chapter they head; other roles → chapters they are a member of.
create or replace function public.chapter_ids_for(p_user_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from public.chapters c where c.head_id = p_user_id
  union
  select m.chapter_id
    from public.chapter_members m
    join public.admin_profiles ap on ap.id = m.user_id
   where m.user_id = p_user_id and ap.role::text <> 'chapter_head';
$$;

-- Core check: permission P for user U on chapter C (C null = organisation-wide → global scope only).
create or replace function public.has_chapter_permission_for(p_user_id uuid, p_permission text, p_chapter_id uuid)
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
      join public.roles r on r.role = ap.role::text
     where ap.id = p_user_id
       and ap.status::text = 'active'
       and rp.permission = p_permission
       and (r.scope = 'global'
            or (p_chapter_id is not null and p_chapter_id in (select public.chapter_ids_for(p_user_id))))
  );
$$;

create or replace function public.has_chapter_permission(p_permission text, p_chapter_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_chapter_permission_for(auth.uid(), p_permission, p_chapter_id);
$$;

-- True when the caller's active role is global in scope.
create or replace function public.is_global_scope()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_profiles ap join public.roles r on r.role = ap.role::text
     where ap.id = auth.uid() and ap.status::text = 'active' and r.scope = 'global' and r.role <> 'pending'
  );
$$;

-- Chapters visible to the caller (all for global scope, otherwise their own).
create or replace function public.visible_chapter_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from public.chapters c
   where public.is_global_scope()
      or c.id in (select public.chapter_ids_for(auth.uid()));
$$;

create or replace function public.require_chapter_permission(p_permission text, p_chapter_id uuid)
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
  if not public.has_chapter_permission_for(v_uid, p_permission, p_chapter_id) then
    raise exception 'You do not have permission to do this for this chapter (%)', p_permission using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

-- Unique slug for a table/column (used by chapters, events, lessons).
create or replace function public.unique_slug(p_table regclass, p_base text, p_exclude_id uuid default null)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_base text := coalesce(public.slugify(p_base), 'item');
  v_slug text := v_base;
  v_n    integer := 1;
  v_taken boolean;
begin
  loop
    execute format('select exists (select 1 from %s where slug = $1 and ($2::uuid is null or id <> $2))', p_table)
      into v_taken using v_slug, p_exclude_id;
    exit when not v_taken;
    v_n := v_n + 1;
    v_slug := v_base || '-' || v_n;
  end loop;
  return v_slug;
end;
$$;

-- -----------------------------------------------------------------------------
-- Keep chapter access consistent when a role changes
-- -----------------------------------------------------------------------------
create or replace function public.chapter_access_on_role_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role is distinct from old.role then
    -- A former chapter head stops heading their chapter.
    if old.role::text = 'chapter_head' then
      perform public.set_audit_context('chapter.head_removed_by_role_change', 'Head no longer has the chapter_head role', null);
      update public.chapters set head_id = null where head_id = new.id;
    end if;
    -- Chapter heads act only through headship; super admins are global; pending has no access.
    if new.role::text in ('chapter_head', 'super_admin', 'pending') then
      perform public.set_audit_context('chapter.member_removed_by_role_change', 'Role does not use chapter membership', null);
      delete from public.chapter_members where user_id = new.id;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists admin_profiles_chapter_access on public.admin_profiles;
create trigger admin_profiles_chapter_access
  after update of role on public.admin_profiles
  for each row execute function public.chapter_access_on_role_change();

-- -----------------------------------------------------------------------------
-- RPCs
-- -----------------------------------------------------------------------------

create or replace function public.chapter_save(
  p_id            uuid,
  p_name          text,
  p_description   text default '',
  p_location      text default '',
  p_contact_email text default null,
  p_contact_phone text default null,
  p_is_public     boolean default true
)
returns public.chapters
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := public.require_permission('chapters.manage');
  v_name   text := btrim(coalesce(p_name, ''));
  v_result public.chapters;
begin
  if char_length(v_name) not between 2 and 120 then
    raise exception 'Chapter name must be 2–120 characters' using errcode = '22023';
  end if;
  if exists (select 1 from public.chapters c where lower(btrim(c.name)) = lower(v_name) and c.id is distinct from p_id) then
    raise exception 'A chapter named "%" already exists', v_name using errcode = '23505';
  end if;

  if p_id is null then
    perform public.set_audit_context('chapter.created', null);
    insert into public.chapters (name, slug, description, location, contact_email, contact_phone, is_public, created_by)
    values (v_name, public.unique_slug('public.chapters', v_name), btrim(coalesce(p_description, '')),
            btrim(coalesce(p_location, '')), nullif(btrim(p_contact_email), ''), nullif(btrim(p_contact_phone), ''),
            coalesce(p_is_public, true), v_actor)
    returning * into v_result;
  else
    if not exists (select 1 from public.chapters where id = p_id) then
      raise exception 'Chapter not found' using errcode = 'P0002';
    end if;
    if (select status from public.chapters where id = p_id) = 'archived' then
      raise exception 'Archived chapters cannot be edited. Restore it first.' using errcode = '22023';
    end if;
    perform public.set_audit_context('chapter.updated', null);
    update public.chapters
       set name = v_name, description = btrim(coalesce(p_description, '')), location = btrim(coalesce(p_location, '')),
           contact_email = nullif(btrim(p_contact_email), ''), contact_phone = nullif(btrim(p_contact_phone), ''),
           is_public = coalesce(p_is_public, true)
     where id = p_id
    returning * into v_result;
  end if;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

create or replace function public.chapter_set_status(p_id uuid, p_action text, p_reason text default null)
returns public.chapters
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := public.require_permission('chapters.manage');
  v_ch     public.chapters;
  v_result public.chapters;
begin
  select * into v_ch from public.chapters where id = p_id for update;
  if not found then
    raise exception 'Chapter not found' using errcode = 'P0002';
  end if;
  if p_action = 'archive' then
    if v_ch.status = 'archived' then
      raise exception 'Chapter is already archived' using errcode = '22023';
    end if;
    perform public.set_audit_context('chapter.archived', p_reason);
    update public.chapters set status = 'archived', archived_at = now() where id = p_id returning * into v_result;
  elsif p_action = 'restore' then
    if v_ch.status = 'active' then
      raise exception 'Chapter is already active' using errcode = '22023';
    end if;
    if v_ch.head_id is not null and exists (
         select 1 from public.chapters c where c.head_id = v_ch.head_id and c.status = 'active' and c.id <> p_id) then
      raise exception 'The chapter head now leads another chapter. Remove or change the head before restoring.' using errcode = '23505';
    end if;
    perform public.set_audit_context('chapter.restored', p_reason);
    update public.chapters set status = 'active', archived_at = null where id = p_id returning * into v_result;
  else
    raise exception 'Invalid action: %', p_action using errcode = '22023';
  end if;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- Assign (or clear, with p_user_id = null) the chapter head.
create or replace function public.chapter_set_head(p_chapter_id uuid, p_user_id uuid)
returns public.chapters
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := public.require_permission('chapters.manage');
  v_ch     public.chapters;
  v_user   public.admin_profiles;
  v_result public.chapters;
begin
  select * into v_ch from public.chapters where id = p_chapter_id for update;
  if not found then
    raise exception 'Chapter not found' using errcode = 'P0002';
  end if;
  if v_ch.status <> 'active' then
    raise exception 'Archived chapters cannot be changed' using errcode = '22023';
  end if;
  if p_user_id is not null then
    select * into v_user from public.admin_profiles where id = p_user_id;
    if not found then
      raise exception 'Account not found' using errcode = 'P0002';
    end if;
    if v_user.role::text <> 'chapter_head' or v_user.status::text <> 'active' then
      raise exception 'Only active accounts with the Chapter Head role can lead a chapter' using errcode = '22023';
    end if;
    if exists (select 1 from public.chapters c where c.head_id = p_user_id and c.status = 'active' and c.id <> p_chapter_id) then
      raise exception '% already leads another active chapter', coalesce(v_user.full_name, 'This account') using errcode = '23505';
    end if;
  end if;
  if v_ch.head_id is not distinct from p_user_id then
    return v_ch;
  end if;
  perform public.set_audit_context(case when p_user_id is null then 'chapter.head_cleared' else 'chapter.head_assigned' end, null);
  update public.chapters set head_id = p_user_id where id = p_chapter_id returning * into v_result;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

create or replace function public.chapter_add_member(p_chapter_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_chapter_permission('chapters.manage_members', p_chapter_id);
  v_user  public.admin_profiles;
begin
  if not exists (select 1 from public.chapters c where c.id = p_chapter_id and c.status = 'active') then
    raise exception 'Chapter not found or archived' using errcode = 'P0002';
  end if;
  select * into v_user from public.admin_profiles where id = p_user_id;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  if v_user.status::text <> 'active' or v_user.role::text = 'pending' then
    raise exception 'Only active, approved accounts can join a chapter' using errcode = '22023';
  end if;
  if v_user.role::text in ('chapter_head', 'super_admin') then
    raise exception 'A % is not added as a member (chapter heads are assigned as head; super admins have access everywhere)',
      replace(v_user.role::text, '_', ' ') using errcode = '22023';
  end if;
  if exists (select 1 from public.chapter_members m where m.chapter_id = p_chapter_id and m.user_id = p_user_id) then
    raise exception '% is already a member of this chapter', coalesce(v_user.full_name, 'This account') using errcode = '23505';
  end if;
  perform public.set_audit_context('chapter.member_added', null);
  insert into public.chapter_members (chapter_id, user_id, added_by) values (p_chapter_id, p_user_id, v_actor);
  perform public.set_audit_context(null, null, null);
end;
$$;

create or replace function public.chapter_remove_member(p_chapter_id uuid, p_user_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_chapter_permission('chapters.manage_members', p_chapter_id);
begin
  perform public.set_audit_context('chapter.member_removed', p_reason);
  delete from public.chapter_members where chapter_id = p_chapter_id and user_id = p_user_id;
  if not found then
    raise exception 'That account is not a member of this chapter' using errcode = 'P0002';
  end if;
  perform public.set_audit_context(null, null, null);
end;
$$;

-- Roster with names. Emails only for users.view or members-managers of this chapter.
create or replace function public.chapter_roster(p_chapter_id uuid)
returns table (user_id uuid, full_name text, email text, role text, status text, is_head boolean, added_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_chapter_permission('chapters.view', p_chapter_id);
  v_emails boolean := public.has_permission('users.view')
                      or public.has_chapter_permission('chapters.manage_members', p_chapter_id);
begin
  return query
    select ap.id, ap.full_name, case when v_emails then ap.email end, ap.role::text, ap.status::text, true, c.updated_at
      from public.chapters c join public.admin_profiles ap on ap.id = c.head_id
     where c.id = p_chapter_id
    union all
    select ap.id, ap.full_name, case when v_emails then ap.email end, ap.role::text, ap.status::text, false, m.added_at
      from public.chapter_members m join public.admin_profiles ap on ap.id = m.user_id
     where m.chapter_id = p_chapter_id
    order by 6 desc, 2;
end;
$$;

-- Accounts that may be added as members of the chapter.
create or replace function public.chapter_member_candidates(p_chapter_id uuid)
returns table (user_id uuid, full_name text, role text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_chapter_permission('chapters.manage_members', p_chapter_id);
begin
  return query
    select ap.id, ap.full_name, ap.role::text
      from public.admin_profiles ap
     where ap.status::text = 'active'
       and ap.role::text not in ('pending', 'chapter_head', 'super_admin')
       and not exists (select 1 from public.chapter_members m where m.chapter_id = p_chapter_id and m.user_id = ap.id)
     order by ap.full_name;
end;
$$;

-- Accounts that may be assigned as chapter head, with the chapter they currently lead.
create or replace function public.chapter_head_candidates()
returns table (user_id uuid, full_name text, current_chapter_id uuid, current_chapter_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_permission('chapters.manage');
begin
  return query
    select ap.id, ap.full_name, c.id, c.name
      from public.admin_profiles ap
      left join public.chapters c on c.head_id = ap.id and c.status = 'active'
     where ap.status::text = 'active' and ap.role::text = 'chapter_head'
     order by ap.full_name;
end;
$$;

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.chapters        enable row level security;
alter table public.chapter_members enable row level security;

revoke all on public.chapters, public.chapter_members from anon, authenticated;
grant select on public.chapters, public.chapter_members to authenticated;

drop policy if exists "chapters_select_scoped" on public.chapters;
create policy "chapters_select_scoped" on public.chapters
  for select to authenticated using (public.has_chapter_permission('chapters.view', id));

drop policy if exists "chapter_members_select_scoped" on public.chapter_members;
create policy "chapter_members_select_scoped" on public.chapter_members
  for select to authenticated using (public.has_chapter_permission('chapters.view', chapter_id));

-- -----------------------------------------------------------------------------
-- Function privileges
-- -----------------------------------------------------------------------------
revoke all on function public.slugify(text)                       from public, anon;
revoke all on function public.try_uuid(text)                      from public, anon;
grant execute on function public.slugify(text)                    to authenticated, service_role;
grant execute on function public.try_uuid(text)                   to authenticated, service_role;

-- Browser-callable (each checks permissions itself)
revoke all on function public.has_chapter_permission(text, uuid)  from public, anon;
revoke all on function public.is_global_scope()                   from public, anon;
revoke all on function public.visible_chapter_ids()               from public, anon;
revoke all on function public.chapter_save(uuid, text, text, text, text, text, boolean) from public, anon;
revoke all on function public.chapter_set_status(uuid, text, text) from public, anon;
revoke all on function public.chapter_set_head(uuid, uuid)        from public, anon;
revoke all on function public.chapter_add_member(uuid, uuid)      from public, anon;
revoke all on function public.chapter_remove_member(uuid, uuid, text) from public, anon;
revoke all on function public.chapter_roster(uuid)                from public, anon;
revoke all on function public.chapter_member_candidates(uuid)     from public, anon;
revoke all on function public.chapter_head_candidates()           from public, anon;
grant execute on function public.has_chapter_permission(text, uuid)  to authenticated;
grant execute on function public.is_global_scope()                   to authenticated;
grant execute on function public.visible_chapter_ids()               to authenticated;
grant execute on function public.chapter_save(uuid, text, text, text, text, text, boolean) to authenticated;
grant execute on function public.chapter_set_status(uuid, text, text) to authenticated;
grant execute on function public.chapter_set_head(uuid, uuid)        to authenticated;
grant execute on function public.chapter_add_member(uuid, uuid)      to authenticated;
grant execute on function public.chapter_remove_member(uuid, uuid, text) to authenticated;
grant execute on function public.chapter_roster(uuid)                to authenticated;
grant execute on function public.chapter_member_candidates(uuid)     to authenticated;
grant execute on function public.chapter_head_candidates()           to authenticated;

-- Service role only
revoke all on function public.chapter_ids_for(uuid)                          from public, anon, authenticated;
revoke all on function public.has_chapter_permission_for(uuid, text, uuid)   from public, anon, authenticated;
grant execute on function public.chapter_ids_for(uuid)                       to service_role;
grant execute on function public.has_chapter_permission_for(uuid, text, uuid) to service_role;

-- Internal only
revoke all on function public.require_chapter_permission(text, uuid)         from public, anon, authenticated, service_role;
revoke all on function public.unique_slug(regclass, text, uuid)              from public, anon, authenticated, service_role;
revoke all on function public.chapter_access_on_role_change()                from public, anon, authenticated, service_role;

commit;
