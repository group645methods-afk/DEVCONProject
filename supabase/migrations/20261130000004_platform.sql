-- =============================================================================
-- LeadCode Admin — Phase 2.4: settings, notifications, announcements, reports,
-- overview dashboard and the read-only public website API.
--
-- STATUS: FOR REVIEW. Requires 20261130000003_lessons.sql.
-- Additive only.
--
-- Reports and the overview return AGGREGATES ONLY (counts, rates). They never
-- return participant names or contact details, so Finance (reports.view) can use
-- them without access to individual registrations. Chapter-scoped roles get
-- numbers for their own chapters only.
--
-- Public website API: views prefixed public_* expose only published / public
-- rows and an explicit list of safe columns. They run with the view owner's
-- rights on purpose (so visitors need no access to the base tables).
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.lessons') is null then
    raise exception 'Apply supabase/migrations/20261130000003_lessons.sql first';
  end if;
end;
$$;

insert into public.app_migrations (version, name) values ('20261130000004', 'platform') on conflict (version) do nothing;

-- =============================================================================
-- 1. Settings
-- =============================================================================
insert into public.system_settings (key, value, value_type, category, label, description, is_public) values
  ('organization_website', '""'::jsonb, 'text', 'general', 'Website', 'Public website address. Empty until set.', true),
  ('support_phone', '""'::jsonb, 'text', 'general', 'Support phone', 'Public contact phone number. Empty until set.', true),
  ('timezone', '"UTC"'::jsonb, 'text', 'system', 'Time zone',
   'IANA time zone used for event session dates and reports, e.g. Asia/Manila.', false),
  ('default_event_capacity', '30'::jsonb, 'integer', 'system', 'Default event capacity',
   'Pre-filled capacity for new events (1–10000).', false),
  ('lesson_material_max_mb', '25'::jsonb, 'integer', 'system', 'Max lesson material size (MB)',
   'Largest file accepted as a lesson material (1–25; the storage bucket limit is 25 MB).', false)
on conflict (key) do nothing;

-- Value rules beyond the type check in admin_update_setting().
create or replace function public.system_settings_validate()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_text text := new.value #>> '{}';
begin
  if new.key = 'timezone' and not exists (select 1 from pg_catalog.pg_timezone_names t where t.name = v_text) then
    raise exception 'Unknown time zone: %', v_text using errcode = '22023';
  elsif new.key = 'default_event_capacity' and (v_text::integer < 1 or v_text::integer > 10000) then
    raise exception 'Default event capacity must be 1–10000' using errcode = '22023';
  elsif new.key = 'lesson_material_max_mb' and (v_text::integer < 1 or v_text::integer > 25) then
    raise exception 'Maximum material size must be 1–25 MB' using errcode = '22023';
  elsif new.key in ('support_email') and v_text <> '' and v_text !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid email address' using errcode = '22023';
  elsif new.key in ('organization_website') and v_text <> '' and v_text !~* '^https?://' then
    raise exception 'The website must start with http:// or https://' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists system_settings_validate on public.system_settings;
create trigger system_settings_validate before insert or update on public.system_settings
  for each row execute function public.system_settings_validate();
revoke all on function public.system_settings_validate() from public, anon, authenticated, service_role;

-- =============================================================================
-- 2. In-app notifications
-- =============================================================================
create table if not exists public.notifications (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.admin_profiles (id) on delete cascade,
  kind       text not null check (kind in ('account_pending', 'lesson_submitted', 'lesson_decision', 'event_registration')),
  title      text not null check (char_length(title) <= 200),
  body       text not null default '' check (char_length(body) <= 1000),
  link       text check (char_length(link) <= 300),
  created_at timestamptz not null default now(),
  read_at    timestamptz
);
create index if not exists notifications_user_idx on public.notifications (user_id, read_at, created_at desc);

create table if not exists public.notification_preferences (
  user_id uuid not null references public.admin_profiles (id) on delete cascade,
  kind    text not null check (kind in ('account_pending', 'lesson_submitted', 'lesson_decision', 'event_registration')),
  enabled boolean not null default true,
  primary key (user_id, kind)
);

-- Internal: notify each recipient unless they turned this kind off.
create or replace function public.notify_users(p_kind text, p_recipients uuid[], p_title text, p_body text, p_link text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, kind, title, body, link)
  select distinct r, p_kind, left(p_title, 200), left(coalesce(p_body, ''), 1000), p_link
    from unnest(p_recipients) r
   where r is not null
     and not exists (select 1 from public.notification_preferences np
                      where np.user_id = r and np.kind = p_kind and not np.enabled);
$$;

create or replace function public.notify_on_new_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform public.notify_users('account_pending',
      array(select ap.id from public.admin_profiles ap where public.has_permission_for(ap.id, 'users.approve')),
      'New registration awaiting approval', coalesce(new.full_name, 'A new account') || ' registered.', '/users');
  exception when others then
    raise warning 'notify_on_new_account: %', sqlerrm; -- never block a sign-up
  end;
  return new;
end;
$$;
drop trigger if exists admin_profiles_notify_new on public.admin_profiles;
create trigger admin_profiles_notify_new after insert on public.admin_profiles
  for each row execute function public.notify_on_new_account();

create or replace function public.notify_on_lesson_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'in_review' and old.status is distinct from 'in_review' then
    perform public.notify_users('lesson_submitted',
      array(select ap.id from public.admin_profiles ap
             where public.has_permission_for(ap.id, 'lessons.review') and ap.id is distinct from auth.uid()),
      'Lesson submitted for review', new.title, '/lessons/' || new.id);
  elsif old.status = 'in_review' and new.status in ('published', 'draft') and new.author_id is distinct from auth.uid() then
    perform public.notify_users('lesson_decision', array[new.author_id],
      case when new.status = 'published' then 'Your lesson was published' else 'Changes requested on your lesson' end,
      new.title, '/lessons/' || new.id);
  end if;
  return new;
end;
$$;
drop trigger if exists lessons_notify_status on public.lessons;
create trigger lessons_notify_status after update of status on public.lessons
  for each row execute function public.notify_on_lesson_status();

create or replace function public.notify_on_registration()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chapter uuid := (select e.chapter_id from public.events e where e.id = new.event_id);
  v_title   text := (select e.title from public.events e where e.id = new.event_id);
begin
  perform public.notify_users('event_registration',
    array(select ap.id from public.admin_profiles ap
           where public.has_chapter_permission_for(ap.id, 'registrations.view', v_chapter)
             and ap.id is distinct from auth.uid()),
    'New event registration', v_title || ' (' || new.status || ')', '/camps/' || new.event_id);
  return new;
end;
$$;
drop trigger if exists event_registrations_notify on public.event_registrations;
create trigger event_registrations_notify after insert on public.event_registrations
  for each row execute function public.notify_on_registration();

create or replace function public.notifications_mark_read(p_ids bigint[] default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.notification_set_preference(p_kind text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  insert into public.notification_preferences (user_id, kind, enabled) values (auth.uid(), p_kind, coalesce(p_enabled, true))
  on conflict (user_id, kind) do update set enabled = excluded.enabled;
end;
$$;

alter table public.notifications            enable row level security;
alter table public.notification_preferences enable row level security;
revoke all on public.notifications, public.notification_preferences from anon, authenticated;
grant select on public.notifications, public.notification_preferences to authenticated;
drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own" on public.notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists "notification_preferences_select_own" on public.notification_preferences;
create policy "notification_preferences_select_own" on public.notification_preferences
  for select to authenticated using (user_id = auth.uid());

-- =============================================================================
-- 3. Announcements (shown on the public website when published)
-- =============================================================================
create table if not exists public.announcements (
  id           uuid primary key default gen_random_uuid(),
  chapter_id   uuid references public.chapters (id) on delete set null, -- null = organisation-wide
  title        text not null check (char_length(btrim(title)) between 3 and 160),
  body         text not null default '' check (char_length(body) <= 5000),
  status       text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  publish_at   timestamptz,
  expires_at   timestamptz,
  published_at timestamptz,
  published_by uuid,
  created_at   timestamptz not null default now(),
  created_by   uuid,
  updated_at   timestamptz not null default now(),
  constraint announcements_window_valid check (expires_at is null or publish_at is null or expires_at > publish_at)
);
create index if not exists announcements_status_idx on public.announcements (status, publish_at);

drop trigger if exists announcements_set_updated_at on public.announcements;
create trigger announcements_set_updated_at before update on public.announcements
  for each row execute function public.set_updated_at();
drop trigger if exists announcements_audit on public.announcements;
create trigger announcements_audit after insert or update or delete on public.announcements
  for each row execute function public.audit_row_change('announcement', 'id');

create or replace function public.announcement_save(
  p_id uuid, p_chapter_id uuid, p_title text, p_body text default '',
  p_publish_at timestamptz default null, p_expires_at timestamptz default null)
returns public.announcements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_chapter uuid := (select a.chapter_id from public.announcements a where a.id = p_id);
  v_actor  uuid := public.require_chapter_permission('announcements.manage', p_chapter_id);
  v_result public.announcements;
begin
  if p_id is not null then
    perform public.require_chapter_permission('announcements.manage', v_old_chapter);
  end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 3 and 160 then
    raise exception 'Title must be 3–160 characters' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.announcements (chapter_id, title, body, publish_at, expires_at, created_by)
    values (p_chapter_id, btrim(p_title), coalesce(p_body, ''), p_publish_at, p_expires_at, v_actor)
    returning * into v_result;
  else
    update public.announcements
       set chapter_id = p_chapter_id, title = btrim(p_title), body = coalesce(p_body, ''),
           publish_at = p_publish_at, expires_at = p_expires_at
     where id = p_id and status <> 'archived'
    returning * into v_result;
    if v_result.id is null then
      raise exception 'Announcement not found or archived' using errcode = 'P0002';
    end if;
  end if;
  return v_result;
end;
$$;

create or replace function public.announcement_set_status(p_id uuid, p_action text)
returns public.announcements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a      public.announcements;
  v_actor  uuid;
  v_result public.announcements;
begin
  select * into v_a from public.announcements where id = p_id for update;
  if not found then
    raise exception 'Announcement not found' using errcode = 'P0002';
  end if;
  v_actor := public.require_chapter_permission('announcements.manage', v_a.chapter_id);
  if p_action = 'publish' and v_a.status = 'draft' then
    update public.announcements set status = 'published', published_at = now(), published_by = v_actor where id = p_id returning * into v_result;
  elsif p_action = 'unpublish' and v_a.status = 'published' then
    update public.announcements set status = 'draft' where id = p_id returning * into v_result;
  elsif p_action = 'archive' and v_a.status <> 'archived' then
    update public.announcements set status = 'archived' where id = p_id returning * into v_result;
  elsif p_action = 'restore' and v_a.status = 'archived' then
    update public.announcements set status = 'draft' where id = p_id returning * into v_result;
  else
    raise exception 'Cannot % an announcement that is %', p_action, v_a.status using errcode = '22023';
  end if;
  return v_result;
end;
$$;

alter table public.announcements enable row level security;
revoke all on public.announcements from anon, authenticated;
grant select on public.announcements to authenticated;
drop policy if exists "announcements_select" on public.announcements;
create policy "announcements_select" on public.announcements
  for select to authenticated using (
    public.has_chapter_permission('announcements.manage', chapter_id)
    or (status = 'published' and public.is_active_admin()));

-- =============================================================================
-- 4. Statistics (aggregates only)
-- =============================================================================

-- Per-chapter numbers for the Chapters page and People by Chapter (chapters.view).
create or replace function public.chapter_stats()
returns table (
  chapter_id uuid, name text, location text, status text, head_id uuid, head_name text,
  members integer, active_members integer, lead_learners integer, curriculum_evaluators integer,
  events_total integer, events_upcoming integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_permission('chapters.view') then
    raise exception 'You do not have permission to do this (chapters.view)' using errcode = '42501';
  end if;
  return query
    select c.id, c.name, c.location, c.status, c.head_id, h.full_name,
           (count(distinct m.user_id) + case when c.head_id is null then 0 else 1 end)::integer,
           (count(distinct m.user_id) filter (where mp.status::text = 'active')
              + case when h.status::text = 'active' then 1 else 0 end)::integer,
           (count(distinct m.user_id) filter (where mp.role::text = 'lead_learner'))::integer,
           (count(distinct m.user_id) filter (where mp.role::text = 'curriculum_evaluator'))::integer,
           (select count(*) from public.events e where e.chapter_id = c.id and e.status <> 'archived')::integer,
           (select count(*) from public.events e where e.chapter_id = c.id and e.status = 'published' and e.ends_at >= now())::integer
      from public.chapters c
      left join public.admin_profiles h on h.id = c.head_id
      left join public.chapter_members m on m.chapter_id = c.id
      left join public.admin_profiles mp on mp.id = m.user_id
     where c.id in (select public.visible_chapter_ids())
     group by c.id, c.name, c.location, c.status, c.head_id, h.full_name, h.status
     order by c.status, c.name;
end;
$$;

-- Users counted for the caller: everyone (global scope) or the members/heads of their chapters.
create or replace function public.scoped_user_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select ap.id from public.admin_profiles ap
   where public.is_global_scope()
      or ap.id in (select c.head_id from public.chapters c where c.id in (select public.visible_chapter_ids()))
      or ap.id in (select m.user_id from public.chapter_members m where m.chapter_id in (select public.visible_chapter_ids()));
$$;

-- Events counted for the caller (scope + optional date range on starts_at).
create or replace function public.scoped_event_ids(p_from date, p_to date)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id from public.events e
   where (public.is_global_scope() or e.chapter_id in (select public.visible_chapter_ids()))
     and (p_from is null or e.starts_at >= p_from::timestamptz)
     and (p_to is null or e.starts_at < (p_to + 1)::timestamptz);
$$;

create or replace function public.report_overview(p_from date default null, p_to date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_permission('reports.view');
begin
  return jsonb_build_object(
    'scope', case when public.is_global_scope() then 'organization' else 'chapter' end,
    'users', (select jsonb_build_object(
                'total', count(*),
                'active', count(*) filter (where ap.status::text = 'active'),
                'pending', count(*) filter (where ap.status::text = 'pending'),
                'disabled', count(*) filter (where ap.status::text = 'disabled'),
                'new_in_range', count(*) filter (where (p_from is null or ap.created_at >= p_from::timestamptz)
                                                   and (p_to is null or ap.created_at < (p_to + 1)::timestamptz)),
                'by_role', coalesce((select jsonb_object_agg(x.role, x.n) from (
                    select a2.role::text as role, count(*) as n from public.admin_profiles a2
                     where a2.id in (select public.scoped_user_ids()) group by a2.role) x), '{}'::jsonb))
                from public.admin_profiles ap where ap.id in (select public.scoped_user_ids())),
    'chapters', (select jsonb_build_object('total', count(*), 'active', count(*) filter (where c.status = 'active'))
                   from public.chapters c where c.id in (select public.visible_chapter_ids())),
    'events', (select jsonb_build_object(
                 'total', count(*),
                 'draft', count(*) filter (where e.status = 'draft'),
                 'published', count(*) filter (where e.status = 'published'),
                 'archived', count(*) filter (where e.status = 'archived'),
                 'upcoming', count(*) filter (where e.status = 'published' and e.starts_at >= now()),
                 'capacity', coalesce(sum(e.capacity) filter (where e.status <> 'archived'), 0))
                 from public.events e where e.id in (select public.scoped_event_ids(p_from, p_to))),
    'registrations', (select jsonb_build_object(
                 'total', count(*),
                 'confirmed', count(*) filter (where r.status = 'confirmed'),
                 'pending', count(*) filter (where r.status = 'pending'),
                 'waitlisted', count(*) filter (where r.status = 'waitlisted'),
                 'cancelled', count(*) filter (where r.status = 'cancelled'))
                 from public.event_registrations r where r.event_id in (select public.scoped_event_ids(p_from, p_to))),
    'attendance', (select jsonb_build_object(
                 'records', count(*),
                 'attended', count(*) filter (where a.status in ('present', 'late')),
                 'rate', case when count(*) = 0 then null
                              else round(100.0 * count(*) filter (where a.status in ('present', 'late')) / count(*), 1) end)
                 from public.event_attendance a where a.event_id in (select public.scoped_event_ids(p_from, p_to))),
    'lessons', (select jsonb_build_object(
                 'total', count(*),
                 'draft', count(*) filter (where l.status = 'draft'),
                 'in_review', count(*) filter (where l.status = 'in_review'),
                 'published', count(*) filter (where l.status = 'published'),
                 'archived', count(*) filter (where l.status = 'archived'),
                 'published_in_range', count(*) filter (where l.published_at is not null
                     and (p_from is null or l.published_at >= p_from::timestamptz)
                     and (p_to is null or l.published_at < (p_to + 1)::timestamptz)),
                 'submitted_in_range', count(*) filter (where l.submitted_at is not null
                     and (p_from is null or l.submitted_at >= p_from::timestamptz)
                     and (p_to is null or l.submitted_at < (p_to + 1)::timestamptz)),
                 'avg_review_hours', round(avg(extract(epoch from (l.reviewed_at - l.submitted_at)) / 3600)
                     filter (where l.reviewed_at is not null and l.submitted_at is not null and l.reviewed_at >= l.submitted_at)::numeric, 1))
                 from public.lessons l)
  );
end;
$$;

create or replace function public.report_chapters(p_from date default null, p_to date default null)
returns table (
  chapter_id uuid, name text, status text, head_name text, members integer, active_members integer,
  lead_learners integer, events integer, published_events integer, registrations integer,
  confirmed integer, attendance_records integer, attended integer, attendance_rate numeric, lessons_assigned integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_permission('reports.view');
begin
  return query
    with ev as (select e.id, e.chapter_id, e.status from public.events e
                 where e.id in (select public.scoped_event_ids(p_from, p_to)))
    select s.chapter_id, s.name, s.status, s.head_name, s.members, s.active_members, s.lead_learners,
           (select count(*) from ev where ev.chapter_id = s.chapter_id)::integer,
           (select count(*) from ev where ev.chapter_id = s.chapter_id and ev.status = 'published')::integer,
           (select count(*) from public.event_registrations r join ev on ev.id = r.event_id where ev.chapter_id = s.chapter_id)::integer,
           (select count(*) from public.event_registrations r join ev on ev.id = r.event_id
             where ev.chapter_id = s.chapter_id and r.status = 'confirmed')::integer,
           (select count(*) from public.event_attendance a join ev on ev.id = a.event_id where ev.chapter_id = s.chapter_id)::integer,
           (select count(*) from public.event_attendance a join ev on ev.id = a.event_id
             where ev.chapter_id = s.chapter_id and a.status in ('present', 'late'))::integer,
           (select case when count(*) = 0 then null
                        else round(100.0 * count(*) filter (where a.status in ('present', 'late')) / count(*), 1) end
              from public.event_attendance a join ev on ev.id = a.event_id where ev.chapter_id = s.chapter_id),
           (select count(*) from public.lessons l where l.chapter_id = s.chapter_id and l.status = 'published')::integer
      from public.chapter_stats() s;
end;
$$;

create or replace function public.report_events(p_from date default null, p_to date default null)
returns table (
  event_id uuid, title text, chapter_name text, category text, status text, starts_at timestamptz,
  capacity integer, registrations integer, confirmed integer, waitlisted integer, cancelled integer,
  attendance_records integer, attended integer, attendance_rate numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_permission('reports.view');
begin
  return query
    select e.id, e.title, c.name, e.category, e.status, e.starts_at, e.capacity,
           (select count(*) from public.event_registrations r where r.event_id = e.id)::integer,
           (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'confirmed')::integer,
           (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'waitlisted')::integer,
           (select count(*) from public.event_registrations r where r.event_id = e.id and r.status = 'cancelled')::integer,
           (select count(*) from public.event_attendance a where a.event_id = e.id)::integer,
           (select count(*) from public.event_attendance a where a.event_id = e.id and a.status in ('present', 'late'))::integer,
           (select case when count(*) = 0 then null
                        else round(100.0 * count(*) filter (where a.status in ('present', 'late')) / count(*), 1) end
              from public.event_attendance a where a.event_id = e.id)
      from public.events e left join public.chapters c on c.id = e.chapter_id
     where e.id in (select public.scoped_event_ids(p_from, p_to))
     order by e.starts_at desc nulls last;
end;
$$;

create or replace function public.report_lessons(p_from date default null, p_to date default null)
returns table (
  category_id uuid, category text, draft integer, in_review integer, published integer, archived integer,
  published_in_range integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_permission('reports.view');
begin
  return query
    select c.id, coalesce(c.name, 'Uncategorised'),
           (count(l.id) filter (where l.status = 'draft'))::integer,
           (count(l.id) filter (where l.status = 'in_review'))::integer,
           (count(l.id) filter (where l.status = 'published'))::integer,
           (count(l.id) filter (where l.status = 'archived'))::integer,
           (count(l.id) filter (where l.published_at is not null
                                  and (p_from is null or l.published_at >= p_from::timestamptz)
                                  and (p_to is null or l.published_at < (p_to + 1)::timestamptz)))::integer
      from public.lessons l left join public.lesson_categories c on c.id = l.category_id
     group by c.id, c.name
     order by coalesce(c.name, 'zzz');
end;
$$;

-- Exports are produced in the browser from the report functions above; this
-- records the export (who, which report, which filters) and enforces reports.export.
create or replace function public.report_record_export(p_report text, p_filters jsonb default '{}'::jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_permission('reports.export');
begin
  if p_report not in ('overview', 'chapters', 'events', 'lessons') then
    raise exception 'Unknown report: %', p_report using errcode = '22023';
  end if;
  perform public.write_audit_log('report.exported', 'report', p_report, 'Report exported', null, null, null,
                                 coalesce(p_filters, '{}'::jsonb));
end;
$$;

-- Overview dashboard for any active admin. Sections the caller may not see are null.
create or replace function public.dashboard_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_admin() then
    raise exception 'Not authorised' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'scope', case when public.is_global_scope() then 'organization' else 'chapter' end,
    'users', (select jsonb_build_object(
                'total', count(*),
                'active', count(*) filter (where ap.status::text = 'active'),
                'by_role', coalesce((select jsonb_object_agg(x.role, x.n) from (
                    select a2.role::text as role, count(*) as n from public.admin_profiles a2
                     where a2.id in (select public.scoped_user_ids()) group by a2.role) x), '{}'::jsonb))
                from public.admin_profiles ap where ap.id in (select public.scoped_user_ids())),
    'pending_approvals', case when public.has_permission('users.approve')
                              then (select count(*) from public.admin_profiles ap where ap.status::text = 'pending') end,
    'chapters', (select jsonb_build_object('total', count(*), 'active', count(*) filter (where c.status = 'active'))
                   from public.chapters c where c.id in (select public.visible_chapter_ids())),
    'events', case when public.has_permission('events.view') then (
                select jsonb_build_object(
                  'total', count(*) filter (where e.status <> 'archived'),
                  'active', count(*) filter (where e.status = 'published' and e.ends_at >= now()),
                  'draft', count(*) filter (where e.status = 'draft'),
                  'by_month', coalesce((select jsonb_agg(jsonb_build_object('month', m.month, 'events', m.n) order by m.month) from (
                      select to_char(date_trunc('month', e2.starts_at), 'YYYY-MM') as month, count(*) as n
                        from public.events e2
                       where e2.id in (select public.scoped_event_ids(null, null)) and e2.status <> 'archived'
                         and e2.starts_at >= date_trunc('month', now()) - interval '5 months'
                         and e2.starts_at < date_trunc('month', now()) + interval '7 months'
                       group by 1) m), '[]'::jsonb))
                from public.events e where e.id in (select public.scoped_event_ids(null, null))) end,
    'lessons', case when public.has_permission('lessons.view') then (
                select jsonb_build_object(
                  'total', count(*) filter (where l.status <> 'archived'),
                  'published', count(*) filter (where l.status = 'published'),
                  'in_review', count(*) filter (where l.status = 'in_review'),
                  'draft', count(*) filter (where l.status = 'draft'))
                from public.lessons l) end,
    'recent_activity', case when public.has_permission('audit.view') then (
                select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'occurred_at', x.occurred_at, 'action', x.action,
                                                             'entity_type', x.entity_type, 'actor_email', x.actor_email)
                                          order by x.id desc), '[]'::jsonb)
                  from (select al.id, al.occurred_at, al.action, al.entity_type, al.actor_email
                          from public.audit_logs al order by al.id desc limit 10) x) end
  );
end;
$$;

-- =============================================================================
-- 5. Public website API (read-only, anon + authenticated)
-- =============================================================================
create or replace view public.public_chapters with (security_barrier = true) as
select c.id, c.slug, c.name, c.description, c.location, c.contact_email
  from public.chapters c
 where c.status = 'active' and c.is_public;

create or replace view public.public_events with (security_barrier = true) as
select e.id, e.slug, e.title, e.description, e.category, e.level, e.age_group, e.location,
       e.starts_at, e.ends_at, e.registration_deadline, e.capacity,
       greatest(e.capacity - (select count(*) from public.event_registrations r
                               where r.event_id = e.id and r.status = 'confirmed'), 0)::integer as spots_left,
       e.image_path, e.chapter_id, c.name as chapter_name, c.slug as chapter_slug
  from public.events e
  left join public.chapters c on c.id = e.chapter_id
 where e.status = 'published'
   and (e.chapter_id is null or (c.status = 'active' and c.is_public));

create or replace view public.public_lessons with (security_barrier = true) as
select l.id, l.slug, l.title, l.summary, l.objectives, l.content, l.level, l.audience, l.sequence,
       l.category_id, lc.name as category_name, l.published_at, l.revision
  from public.lessons l
  left join public.lesson_categories lc on lc.id = l.category_id
 where l.status = 'published';

create or replace view public.public_lesson_materials with (security_barrier = true) as
select m.id, m.lesson_id, m.file_name, m.mime_type, m.size_bytes, m.storage_path
  from public.lesson_materials m join public.lessons l on l.id = m.lesson_id
 where l.status = 'published';

create or replace view public.public_announcements with (security_barrier = true) as
select a.id, a.title, a.body, a.chapter_id, c.name as chapter_name,
       coalesce(a.publish_at, a.published_at) as published_at, a.expires_at
  from public.announcements a
  left join public.chapters c on c.id = a.chapter_id
 where a.status = 'published'
   and (a.publish_at is null or a.publish_at <= now())
   and (a.expires_at is null or a.expires_at > now());

revoke all on public.public_chapters, public.public_events, public.public_lessons,
              public.public_lesson_materials, public.public_announcements from anon, authenticated;
grant select on public.public_chapters, public.public_events, public.public_lessons,
               public.public_lesson_materials, public.public_announcements to anon, authenticated;

-- =============================================================================
-- 6. Function privileges
-- =============================================================================
revoke all on function public.notifications_mark_read(bigint[])         from public, anon;
revoke all on function public.notification_set_preference(text, boolean) from public, anon;
revoke all on function public.announcement_save(uuid, uuid, text, text, timestamptz, timestamptz) from public, anon;
revoke all on function public.announcement_set_status(uuid, text)       from public, anon;
revoke all on function public.chapter_stats()                           from public, anon;
revoke all on function public.report_overview(date, date)               from public, anon;
revoke all on function public.report_chapters(date, date)               from public, anon;
revoke all on function public.report_events(date, date)                 from public, anon;
revoke all on function public.report_lessons(date, date)                from public, anon;
revoke all on function public.report_record_export(text, jsonb)         from public, anon;
revoke all on function public.dashboard_overview()                      from public, anon;
grant execute on function public.notifications_mark_read(bigint[])         to authenticated;
grant execute on function public.notification_set_preference(text, boolean) to authenticated;
grant execute on function public.announcement_save(uuid, uuid, text, text, timestamptz, timestamptz) to authenticated;
grant execute on function public.announcement_set_status(uuid, text)       to authenticated;
grant execute on function public.chapter_stats()                           to authenticated;
grant execute on function public.report_overview(date, date)               to authenticated;
grant execute on function public.report_chapters(date, date)               to authenticated;
grant execute on function public.report_events(date, date)                 to authenticated;
grant execute on function public.report_lessons(date, date)                to authenticated;
grant execute on function public.report_record_export(text, jsonb)         to authenticated;
grant execute on function public.dashboard_overview()                      to authenticated;

revoke all on function public.scoped_user_ids()                         from public, anon, authenticated;
revoke all on function public.scoped_event_ids(date, date)              from public, anon, authenticated;
revoke all on function public.notify_users(text, uuid[], text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.notify_on_new_account()                   from public, anon, authenticated, service_role;
revoke all on function public.notify_on_lesson_status()                 from public, anon, authenticated, service_role;
revoke all on function public.notify_on_registration()                  from public, anon, authenticated, service_role;

commit;
