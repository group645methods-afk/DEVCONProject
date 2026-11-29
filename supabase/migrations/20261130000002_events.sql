-- =============================================================================
-- LeadCode Admin — Phase 2.2: camps & events, readiness, registrations, attendance
--
-- STATUS: FOR REVIEW. Requires 20261130000001_chapters.sql.
-- Additive only. Creates the private Storage bucket "event-images".
--
-- CHILD DATA: event_registrations holds minors' data. Minimum fields only
-- (name, age, guardian name + contact, consent). Readable only with
-- registrations.view for the event's chapter (Super Admin, Operations, and the
-- chapter's head). Finance has no registrations.view: it gets aggregates only
-- (event_stats, reports). Audit rows for registrations never contain names or
-- contact details. Nothing here is exposed to anonymous visitors.
-- =============================================================================

begin;

do $$
begin
  if to_regprocedure('public.has_chapter_permission(text, uuid)') is null then
    raise exception 'Apply supabase/migrations/20261130000001_chapters.sql first';
  end if;
end;
$$;

insert into public.app_migrations (version, name) values ('20261130000002', 'events') on conflict (version) do nothing;

-- -----------------------------------------------------------------------------
-- Audit: "strict" mode also applies the column allow-list to UPDATE diffs.
-- Backward-compatible replacement of the Phase 1 function (4th trigger argument).
-- -----------------------------------------------------------------------------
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
  v_strict boolean := tg_nargs > 3 and tg_argv[3] = 'strict';
  v_action text   := nullif(current_setting('leadcode.audit_action', true), '');
  v_reason text   := nullif(current_setting('leadcode.audit_reason', true), '');
  v_actor  uuid   := nullif(current_setting('leadcode.audit_actor', true), '')::uuid;
  v_row    jsonb;
  v_old    jsonb;
  v_new    jsonb;
  v_hidden integer;
begin
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(n.key, n.value), jsonb_object_agg(n.key, to_jsonb(old) -> n.key)
      into v_new, v_old
      from jsonb_each(to_jsonb(new)) n
     where n.key <> 'updated_at'
       and (to_jsonb(old) -> n.key) is distinct from n.value
       and (not v_strict or n.key = any (v_keep));

    if v_strict then
      -- Count changed private columns without recording their values.
      select count(*) into v_hidden
        from jsonb_each(to_jsonb(new)) n
       where n.key <> 'updated_at' and not (n.key = any (v_keep))
         and (to_jsonb(old) -> n.key) is distinct from n.value;
      if v_new is null and v_hidden > 0 then
        v_new := '{}'::jsonb;
        v_old := '{}'::jsonb;
      end if;
    end if;

    if v_new is not null then
      perform public.write_audit_log(coalesce(v_action, v_entity || '.updated'), v_entity,
                                     to_jsonb(new) ->> v_id_col, null, v_reason, v_old, v_new,
                                     case when coalesce(v_hidden, 0) > 0
                                          then jsonb_build_object('private_fields_changed', v_hidden)
                                          else '{}'::jsonb end,
                                     v_actor);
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
      raise warning 'audit_row_change: could not log insert on %: %', tg_table_name, sqlerrm;
    end;
    return new;
  end if;

  perform public.write_audit_log(coalesce(v_action, v_entity || '.deleted'), v_entity,
                                 to_jsonb(old) ->> v_id_col, null, v_reason, v_row, null,
                                 '{}'::jsonb, v_actor);
  return old;
end;
$$;
revoke all on function public.audit_row_change() from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table if not exists public.events (
  id                    uuid primary key default gen_random_uuid(),
  chapter_id            uuid references public.chapters (id) on delete restrict, -- null = organisation-wide
  title                 text not null check (char_length(btrim(title)) between 3 and 160),
  slug                  text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description           text not null default '' check (char_length(description) <= 5000),
  category              text not null default 'camp'
                        check (category in ('camp', 'workshop', 'competition', 'meetup', 'webinar', 'other')),
  level                 text check (level in ('beginner', 'intermediate', 'advanced', 'all')),
  age_group             text not null default '' check (char_length(age_group) <= 40),
  location              text not null default '' check (char_length(location) <= 200),
  starts_at             timestamptz,
  ends_at               timestamptz,
  registration_deadline timestamptz,
  capacity              integer check (capacity between 1 and 10000),
  status                text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  image_path            text check (char_length(image_path) <= 400),
  published_at          timestamptz,
  published_by          uuid,
  created_at            timestamptz not null default now(),
  created_by            uuid,
  updated_at            timestamptz not null default now(),
  constraint events_dates_valid    check (ends_at is null or starts_at is null or ends_at >= starts_at),
  constraint events_deadline_valid check (registration_deadline is null or ends_at is null or registration_deadline <= ends_at),
  constraint events_published_complete check (
    status <> 'published' or (starts_at is not null and ends_at is not null and capacity is not null and char_length(btrim(location)) > 0))
);
create index if not exists events_chapter_idx   on public.events (chapter_id);
create index if not exists events_status_idx    on public.events (status);
create index if not exists events_starts_at_idx on public.events (starts_at);

create table if not exists public.event_readiness_lanes (
  event_id uuid not null references public.events (id) on delete cascade,
  lane     text not null check (lane in ('curriculum', 'operations', 'finance', 'volunteers')),
  owner_id uuid references public.admin_profiles (id) on delete set null,
  primary key (event_id, lane)
);

create table if not exists public.event_readiness_tasks (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null,
  lane       text not null,
  title      text not null check (char_length(btrim(title)) between 2 and 200),
  status     text not null default 'not_started' check (status in ('not_started', 'in_progress', 'done', 'blocked')),
  notes      text not null default '' check (char_length(notes) <= 2000),
  due_date   date,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  foreign key (event_id, lane) references public.event_readiness_lanes (event_id, lane) on delete cascade
);
create index if not exists event_readiness_tasks_event_idx on public.event_readiness_tasks (event_id, lane, sort_order);

create table if not exists public.event_registrations (
  id                  uuid primary key default gen_random_uuid(),
  event_id            uuid not null references public.events (id) on delete restrict,
  participant_name    text not null check (char_length(btrim(participant_name)) between 2 and 120),
  participant_age     integer check (participant_age between 3 and 21),
  guardian_name       text not null check (char_length(btrim(guardian_name)) between 2 and 120),
  guardian_email      text check (guardian_email is null or guardian_email ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  guardian_phone      text check (guardian_phone is null or guardian_phone ~ '^[0-9+() -]{6,30}$'),
  consent_given       boolean not null check (consent_given),
  consent_recorded_at timestamptz not null default now(),
  consent_version     text not null default 'v1' check (char_length(consent_version) <= 40),
  status              text not null default 'pending' check (status in ('pending', 'confirmed', 'waitlisted', 'cancelled')),
  notes               text not null default '' check (char_length(notes) <= 1000),
  source              text not null default 'admin' check (source in ('admin', 'website')),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  constraint event_registrations_guardian_contact check (guardian_email is not null or guardian_phone is not null)
);
create index if not exists event_registrations_event_idx on public.event_registrations (event_id, status);
create unique index if not exists event_registrations_no_duplicates on public.event_registrations
  (event_id, lower(btrim(participant_name)), lower(coalesce(guardian_email, '')), coalesce(guardian_phone, ''));

create table if not exists public.event_attendance (
  registration_id uuid not null references public.event_registrations (id) on delete cascade,
  event_id        uuid not null references public.events (id) on delete cascade,
  session_date    date not null,
  status          text not null check (status in ('present', 'absent', 'late', 'excused')),
  recorded_at     timestamptz not null default now(),
  recorded_by     uuid,
  primary key (registration_id, session_date)
);
create index if not exists event_attendance_event_idx on public.event_attendance (event_id, session_date);

-- -----------------------------------------------------------------------------
-- Triggers
-- -----------------------------------------------------------------------------
drop trigger if exists events_set_updated_at on public.events;
create trigger events_set_updated_at before update on public.events
  for each row execute function public.set_updated_at();
drop trigger if exists event_readiness_tasks_set_updated_at on public.event_readiness_tasks;
create trigger event_readiness_tasks_set_updated_at before update on public.event_readiness_tasks
  for each row execute function public.set_updated_at();
drop trigger if exists event_registrations_set_updated_at on public.event_registrations;
create trigger event_registrations_set_updated_at before update on public.event_registrations
  for each row execute function public.set_updated_at();

-- Every event gets the four readiness lanes.
create or replace function public.events_create_lanes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.event_readiness_lanes (event_id, lane)
  select new.id, l from unnest(array['curriculum', 'operations', 'finance', 'volunteers']) l
  on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists events_create_lanes on public.events;
create trigger events_create_lanes after insert on public.events
  for each row execute function public.events_create_lanes();

-- Capacity: confirmed registrations may never exceed the event capacity.
create or replace function public.event_registrations_enforce_capacity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_capacity  integer;
  v_confirmed integer;
begin
  if new.status = 'confirmed' and (tg_op = 'INSERT' or old.status is distinct from 'confirmed') then
    select e.capacity into v_capacity from public.events e where e.id = new.event_id for update;
    select count(*) into v_confirmed from public.event_registrations r
     where r.event_id = new.event_id and r.status = 'confirmed' and r.id <> new.id;
    if v_capacity is not null and v_confirmed >= v_capacity then
      raise exception 'This event is full (% of % places confirmed). Add the participant to the waitlist instead.',
        v_confirmed, v_capacity using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists event_registrations_capacity on public.event_registrations;
create trigger event_registrations_capacity before insert or update of status on public.event_registrations
  for each row execute function public.event_registrations_enforce_capacity();

drop trigger if exists events_audit on public.events;
create trigger events_audit after insert or update or delete on public.events
  for each row execute function public.audit_row_change('event', 'id');
drop trigger if exists event_readiness_lanes_audit on public.event_readiness_lanes;
create trigger event_readiness_lanes_audit after update on public.event_readiness_lanes
  for each row execute function public.audit_row_change('event_lane', 'event_id');
drop trigger if exists event_readiness_tasks_audit on public.event_readiness_tasks;
create trigger event_readiness_tasks_audit after insert or update or delete on public.event_readiness_tasks
  for each row execute function public.audit_row_change('event_task', 'id');
-- Child data: only non-identifying columns ever reach the audit log.
drop trigger if exists event_registrations_audit on public.event_registrations;
create trigger event_registrations_audit after insert or update or delete on public.event_registrations
  for each row execute function public.audit_row_change('event_registration', 'id', 'event_id,status,source,consent_version', 'strict');
drop trigger if exists event_attendance_audit on public.event_attendance;
create trigger event_attendance_audit after insert or update or delete on public.event_attendance
  for each row execute function public.audit_row_change('event_attendance', 'registration_id', 'event_id,session_date,status', 'strict');

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create or replace function public.event_chapter_id(p_event_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.chapter_id from public.events e where e.id = p_event_id;
$$;

create or replace function public.can_view_event(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.events e where e.id = p_event_id)
     and public.has_chapter_permission('events.view', public.event_chapter_id(p_event_id));
$$;

-- Event-local session dates use the configured timezone (system_settings.timezone, default UTC).
create or replace function public.app_timezone()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.value #>> '{}' from public.system_settings s where s.key = 'timezone'), 'UTC');
$$;

-- -----------------------------------------------------------------------------
-- RPCs: events
-- -----------------------------------------------------------------------------
create or replace function public.event_save(
  p_id                    uuid,
  p_chapter_id            uuid,
  p_title                 text,
  p_description           text default '',
  p_category              text default 'camp',
  p_level                 text default null,
  p_age_group             text default '',
  p_location              text default '',
  p_starts_at             timestamptz default null,
  p_ends_at               timestamptz default null,
  p_registration_deadline timestamptz default null,
  p_capacity              integer default null
)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := public.require_chapter_permission('events.manage', p_chapter_id);
  v_title  text := btrim(coalesce(p_title, ''));
  v_old    public.events;
  v_result public.events;
begin
  if char_length(v_title) not between 3 and 160 then
    raise exception 'Title must be 3–160 characters' using errcode = '22023';
  end if;
  if p_chapter_id is not null and not exists (select 1 from public.chapters c where c.id = p_chapter_id and c.status = 'active') then
    raise exception 'Chapter not found or archived' using errcode = '22023';
  end if;
  if p_starts_at is not null and p_ends_at is not null and p_ends_at < p_starts_at then
    raise exception 'The event cannot end before it starts' using errcode = '22023';
  end if;
  if p_registration_deadline is not null and p_ends_at is not null and p_registration_deadline > p_ends_at then
    raise exception 'The registration deadline must be before the event ends' using errcode = '22023';
  end if;

  if p_id is null then
    perform public.set_audit_context('event.created', null);
    insert into public.events (chapter_id, title, slug, description, category, level, age_group, location,
                               starts_at, ends_at, registration_deadline, capacity, created_by)
    values (p_chapter_id, v_title, public.unique_slug('public.events', v_title), btrim(coalesce(p_description, '')),
            coalesce(p_category, 'camp'), nullif(p_level, ''), btrim(coalesce(p_age_group, '')), btrim(coalesce(p_location, '')),
            p_starts_at, p_ends_at, p_registration_deadline, p_capacity, v_actor)
    returning * into v_result;
  else
    select * into v_old from public.events where id = p_id for update;
    if not found then
      raise exception 'Event not found' using errcode = 'P0002';
    end if;
    -- Moving an event between chapters needs permission on both.
    perform public.require_chapter_permission('events.manage', v_old.chapter_id);
    if v_old.status = 'archived' then
      raise exception 'Archived events cannot be edited. Restore it first.' using errcode = '22023';
    end if;
    if p_capacity is not null and p_capacity < (select count(*) from public.event_registrations r
                                                 where r.event_id = p_id and r.status = 'confirmed') then
      raise exception 'Capacity cannot be lower than the number of confirmed participants' using errcode = '22023';
    end if;
    perform public.set_audit_context('event.updated', null);
    update public.events
       set chapter_id = p_chapter_id, title = v_title, description = btrim(coalesce(p_description, '')),
           category = coalesce(p_category, 'camp'), level = nullif(p_level, ''), age_group = btrim(coalesce(p_age_group, '')),
           location = btrim(coalesce(p_location, '')), starts_at = p_starts_at, ends_at = p_ends_at,
           registration_deadline = p_registration_deadline, capacity = p_capacity
     where id = p_id
    returning * into v_result;
  end if;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

create or replace function public.event_set_status(p_id uuid, p_action text, p_reason text default null)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ev     public.events;
  v_actor  uuid;
  v_result public.events;
begin
  select * into v_ev from public.events where id = p_id for update;
  if not found then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;
  v_actor := public.require_chapter_permission('events.publish', v_ev.chapter_id);

  if p_action = 'publish' then
    if v_ev.status <> 'draft' then
      raise exception 'Only draft events can be published (current status: %)', v_ev.status using errcode = '22023';
    end if;
    if v_ev.starts_at is null or v_ev.ends_at is null or v_ev.capacity is null or btrim(v_ev.location) = '' then
      raise exception 'Add a start date, end date, location and capacity before publishing' using errcode = '22023';
    end if;
    perform public.set_audit_context('event.published', p_reason);
    update public.events set status = 'published', published_at = now(), published_by = v_actor where id = p_id returning * into v_result;
  elsif p_action = 'unpublish' then
    if v_ev.status <> 'published' then
      raise exception 'Only published events can be unpublished' using errcode = '22023';
    end if;
    perform public.set_audit_context('event.unpublished', p_reason);
    update public.events set status = 'draft' where id = p_id returning * into v_result;
  elsif p_action = 'archive' then
    if v_ev.status = 'archived' then
      raise exception 'Event is already archived' using errcode = '22023';
    end if;
    perform public.set_audit_context('event.archived', p_reason);
    update public.events set status = 'archived' where id = p_id returning * into v_result;
  elsif p_action = 'restore' then
    if v_ev.status <> 'archived' then
      raise exception 'Only archived events can be restored' using errcode = '22023';
    end if;
    perform public.set_audit_context('event.restored', p_reason);
    update public.events set status = 'draft' where id = p_id returning * into v_result;
  else
    raise exception 'Invalid action: %', p_action using errcode = '22023';
  end if;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- Record (or clear) the event image. The file must already be uploaded to
-- event-images/<event id>/... (Storage policies allow that for events.manage).
create or replace function public.event_set_image(p_id uuid, p_path text)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := public.require_chapter_permission('events.manage', public.event_chapter_id(p_id));
  v_result public.events;
begin
  if p_path is not null then
    if split_part(p_path, '/', 1) <> p_id::text then
      raise exception 'The image must be stored under this event''s folder' using errcode = '22023';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'event-images' and o.name = p_path) then
      raise exception 'Image not found in storage. Upload it first.' using errcode = 'P0002';
    end if;
  end if;
  perform public.set_audit_context('event.image_changed', null);
  update public.events set image_path = p_path where id = p_id returning * into v_result;
  perform public.set_audit_context(null, null, null);
  if v_result.id is null then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;
  return v_result;
end;
$$;

-- Aggregate statistics (no names). Visible to anyone who can view the event, including Finance.
create or replace function public.event_stats(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_chapter_permission('events.view', public.event_chapter_id(p_event_id));
  v_ev    public.events;
begin
  select * into v_ev from public.events where id = p_event_id;
  if not found then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'capacity', v_ev.capacity,
    'registrations', (select count(*) from public.event_registrations r where r.event_id = p_event_id),
    'by_status', coalesce((select jsonb_object_agg(s.status, s.n) from (
        select r.status, count(*) as n from public.event_registrations r where r.event_id = p_event_id group by r.status) s), '{}'::jsonb),
    'attendance_by_date', coalesce((select jsonb_agg(jsonb_build_object('date', a.session_date, 'present', a.present,
                                                                         'late', a.late, 'absent', a.absent, 'excused', a.excused)
                                                     order by a.session_date) from (
        select session_date,
               count(*) filter (where status = 'present') as present,
               count(*) filter (where status = 'late') as late,
               count(*) filter (where status = 'absent') as absent,
               count(*) filter (where status = 'excused') as excused
          from public.event_attendance where event_id = p_event_id group by session_date) a), '[]'::jsonb),
    'lanes', coalesce((select jsonb_agg(jsonb_build_object('lane', l.lane, 'total', l.total, 'done', l.done, 'status', l.status))
                         from (select ln.lane,
                                      count(t.id) as total,
                                      count(t.id) filter (where t.status = 'done') as done,
                                      case when count(t.id) = 0 then 'not_started'
                                           when count(t.id) filter (where t.status = 'blocked') > 0 then 'blocked'
                                           when count(t.id) = count(t.id) filter (where t.status = 'done') then 'ready'
                                           when count(t.id) filter (where t.status in ('in_progress', 'done')) > 0 then 'in_progress'
                                           else 'not_started' end as status
                                 from public.event_readiness_lanes ln
                                 left join public.event_readiness_tasks t on t.event_id = ln.event_id and t.lane = ln.lane
                                where ln.event_id = p_event_id group by ln.lane) l), '[]'::jsonb)
  );
end;
$$;

-- Per-event lane summary for the events list (respects RLS: security invoker).
create or replace view public.event_lane_summary with (security_invoker = true) as
select ln.event_id, ln.lane, ln.owner_id,
       count(t.id)::integer as total,
       (count(t.id) filter (where t.status = 'done'))::integer as done,
       case when count(t.id) = 0 then 'not_started'
            when count(t.id) filter (where t.status = 'blocked') > 0 then 'blocked'
            when count(t.id) = count(t.id) filter (where t.status = 'done') then 'ready'
            when count(t.id) filter (where t.status in ('in_progress', 'done')) > 0 then 'in_progress'
            else 'not_started' end as status
  from public.event_readiness_lanes ln
  left join public.event_readiness_tasks t on t.event_id = ln.event_id and t.lane = ln.lane
 group by ln.event_id, ln.lane, ln.owner_id;

-- -----------------------------------------------------------------------------
-- RPCs: readiness
-- -----------------------------------------------------------------------------
create or replace function public.readiness_set_lane_owner(p_event_id uuid, p_lane text, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chapter uuid := public.event_chapter_id(p_event_id);
  v_actor   uuid := public.require_chapter_permission('events.manage', v_chapter);
begin
  if p_user_id is not null and not exists (
       select 1 from public.admin_profiles ap join public.roles r on r.role = ap.role::text
        where ap.id = p_user_id and ap.status::text = 'active' and r.role <> 'pending'
          and (r.scope = 'global' or (v_chapter is not null and v_chapter in (select public.chapter_ids_for(ap.id))))) then
    raise exception 'The lane owner must be an active admin with access to this event''s chapter' using errcode = '22023';
  end if;
  perform public.set_audit_context('event.lane_owner_changed', null);
  update public.event_readiness_lanes set owner_id = p_user_id where event_id = p_event_id and lane = p_lane;
  if not found then
    raise exception 'Lane not found' using errcode = 'P0002';
  end if;
  perform public.set_audit_context(null, null, null);
end;
$$;

-- Accounts that can own a readiness lane for this event.
create or replace function public.event_owner_candidates(p_event_id uuid)
returns table (user_id uuid, full_name text, role text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_chapter uuid := public.event_chapter_id(p_event_id);
  v_actor   uuid := public.require_chapter_permission('events.manage', v_chapter);
begin
  return query
    select ap.id, ap.full_name, ap.role::text
      from public.admin_profiles ap join public.roles r on r.role = ap.role::text
     where ap.status::text = 'active' and r.role <> 'pending'
       and (r.scope = 'global' or (v_chapter is not null and v_chapter in (select public.chapter_ids_for(ap.id))))
     order by ap.full_name;
end;
$$;

create or replace function public.readiness_task_save(
  p_id uuid, p_event_id uuid, p_lane text, p_title text,
  p_status text default 'not_started', p_notes text default '', p_due_date date default null)
returns public.event_readiness_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event  uuid := coalesce((select t.event_id from public.event_readiness_tasks t where t.id = p_id), p_event_id);
  v_actor  uuid := public.require_chapter_permission('events.manage', public.event_chapter_id(v_event));
  v_result public.event_readiness_tasks;
begin
  if (select e.status from public.events e where e.id = v_event) = 'archived' then
    raise exception 'Archived events cannot be changed' using errcode = '22023';
  end if;
  if p_id is null then
    perform public.set_audit_context('event.task_created', null);
    insert into public.event_readiness_tasks (event_id, lane, title, status, notes, due_date, sort_order, created_by)
    values (v_event, p_lane, btrim(coalesce(p_title, '')), coalesce(p_status, 'not_started'), coalesce(p_notes, ''), p_due_date,
            coalesce((select max(t.sort_order) + 1 from public.event_readiness_tasks t where t.event_id = v_event and t.lane = p_lane), 0),
            v_actor)
    returning * into v_result;
  else
    perform public.set_audit_context('event.task_updated', null);
    update public.event_readiness_tasks
       set lane = coalesce(p_lane, lane), title = btrim(coalesce(p_title, title)), status = coalesce(p_status, status),
           notes = coalesce(p_notes, notes), due_date = p_due_date
     where id = p_id
    returning * into v_result;
  end if;
  perform public.set_audit_context(null, null, null);
  if v_result.id is null then
    raise exception 'Task not found' using errcode = 'P0002';
  end if;
  return v_result;
end;
$$;

create or replace function public.readiness_task_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event uuid := (select t.event_id from public.event_readiness_tasks t where t.id = p_id);
  v_actor uuid;
begin
  if v_event is null then
    raise exception 'Task not found' using errcode = 'P0002';
  end if;
  v_actor := public.require_chapter_permission('events.manage', public.event_chapter_id(v_event));
  perform public.set_audit_context('event.task_deleted', null);
  delete from public.event_readiness_tasks where id = p_id;
  perform public.set_audit_context(null, null, null);
end;
$$;

-- -----------------------------------------------------------------------------
-- RPCs: registrations and attendance (child data)
-- -----------------------------------------------------------------------------
create or replace function public.registration_save(
  p_id               uuid,
  p_event_id         uuid,
  p_participant_name text,
  p_participant_age  integer,
  p_guardian_name    text,
  p_guardian_email   text,
  p_guardian_phone   text,
  p_consent_given    boolean,
  p_notes            text default ''
)
returns public.event_registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event  uuid := coalesce((select r.event_id from public.event_registrations r where r.id = p_id), p_event_id);
  v_actor  uuid := public.require_chapter_permission('registrations.manage', public.event_chapter_id(v_event));
  v_ev     public.events;
  v_status text;
  v_result public.event_registrations;
begin
  select * into v_ev from public.events where id = v_event for update;
  if not found then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;
  if v_ev.status = 'archived' then
    raise exception 'Archived events cannot take registrations' using errcode = '22023';
  end if;
  if p_consent_given is not true then
    raise exception 'Guardian consent is required to register a participant' using errcode = '22023';
  end if;
  if nullif(btrim(p_guardian_email), '') is null and nullif(btrim(p_guardian_phone), '') is null then
    raise exception 'Provide a guardian email address or phone number' using errcode = '22023';
  end if;

  begin
    if p_id is null then
      v_status := case when v_ev.capacity is not null
                        and (select count(*) from public.event_registrations r where r.event_id = v_event and r.status = 'confirmed') >= v_ev.capacity
                       then 'waitlisted' else 'confirmed' end;
      perform public.set_audit_context('registration.created', null);
      insert into public.event_registrations (event_id, participant_name, participant_age, guardian_name, guardian_email,
                                              guardian_phone, consent_given, status, notes, created_by, updated_by)
      values (v_event, btrim(p_participant_name), p_participant_age, btrim(p_guardian_name), nullif(btrim(p_guardian_email), ''),
              nullif(btrim(p_guardian_phone), ''), true, v_status, coalesce(btrim(p_notes), ''), v_actor, v_actor)
      returning * into v_result;
    else
      perform public.set_audit_context('registration.updated', null);
      update public.event_registrations
         set participant_name = btrim(p_participant_name), participant_age = p_participant_age,
             guardian_name = btrim(p_guardian_name), guardian_email = nullif(btrim(p_guardian_email), ''),
             guardian_phone = nullif(btrim(p_guardian_phone), ''), notes = coalesce(btrim(p_notes), ''), updated_by = v_actor
       where id = p_id
      returning * into v_result;
      if v_result.id is null then
        raise exception 'Registration not found' using errcode = 'P0002';
      end if;
    end if;
  exception when unique_violation then
    raise exception 'This participant is already registered for this event' using errcode = '23505';
  end;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

create or replace function public.registration_set_status(p_id uuid, p_status text)
returns public.event_registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event  uuid := (select r.event_id from public.event_registrations r where r.id = p_id);
  v_actor  uuid;
  v_result public.event_registrations;
begin
  if v_event is null then
    raise exception 'Registration not found' using errcode = 'P0002';
  end if;
  v_actor := public.require_chapter_permission('registrations.manage', public.event_chapter_id(v_event));
  if p_status not in ('pending', 'confirmed', 'waitlisted', 'cancelled') then
    raise exception 'Invalid status: %', p_status using errcode = '22023';
  end if;
  perform public.set_audit_context('registration.status_changed', null);
  update public.event_registrations set status = p_status, updated_by = v_actor where id = p_id returning * into v_result;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- Permanently removes a participant's data (e.g. a guardian's erasure request).
create or replace function public.registration_delete(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event uuid := (select r.event_id from public.event_registrations r where r.id = p_id);
  v_actor uuid;
begin
  if v_event is null then
    raise exception 'Registration not found' using errcode = 'P0002';
  end if;
  v_actor := public.require_chapter_permission('registrations.manage', public.event_chapter_id(v_event));
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'A reason is required to delete participant data' using errcode = '22023';
  end if;
  perform public.set_audit_context('registration.deleted', btrim(p_reason));
  delete from public.event_registrations where id = p_id;
  perform public.set_audit_context(null, null, null);
end;
$$;

-- Record attendance for several participants on one session date.
-- p_entries: [{"registration_id": "...", "status": "present|absent|late|excused|null"}] (null clears)
create or replace function public.attendance_record(p_event_id uuid, p_session_date date, p_entries jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := public.require_chapter_permission('attendance.manage', public.event_chapter_id(p_event_id));
  v_ev    public.events;
  v_tz    text := public.app_timezone();
  v_entry jsonb;
  v_reg   uuid;
  v_st    text;
  v_n     integer := 0;
begin
  select * into v_ev from public.events where id = p_event_id;
  if not found then
    raise exception 'Event not found' using errcode = 'P0002';
  end if;
  if v_ev.starts_at is null or v_ev.ends_at is null
     or p_session_date not between (v_ev.starts_at at time zone v_tz)::date and (v_ev.ends_at at time zone v_tz)::date then
    raise exception 'The session date must fall within the event dates' using errcode = '22023';
  end if;
  if jsonb_typeof(p_entries) <> 'array' then
    raise exception 'Entries must be a list' using errcode = '22023';
  end if;

  perform public.set_audit_context('attendance.recorded', null);
  for v_entry in select * from jsonb_array_elements(p_entries) loop
    v_reg := public.try_uuid(v_entry ->> 'registration_id');
    v_st  := v_entry ->> 'status';
    if v_reg is null or not exists (select 1 from public.event_registrations r
                                     where r.id = v_reg and r.event_id = p_event_id and r.status = 'confirmed') then
      raise exception 'Attendance can only be recorded for confirmed participants of this event' using errcode = '22023';
    end if;
    if v_st is null then
      delete from public.event_attendance where registration_id = v_reg and session_date = p_session_date;
    elsif v_st in ('present', 'absent', 'late', 'excused') then
      insert into public.event_attendance (registration_id, event_id, session_date, status, recorded_by)
      values (v_reg, p_event_id, p_session_date, v_st, v_actor)
      on conflict (registration_id, session_date)
      do update set status = excluded.status, recorded_at = now(), recorded_by = excluded.recorded_by;
    else
      raise exception 'Invalid attendance status: %', v_st using errcode = '22023';
    end if;
    v_n := v_n + 1;
  end loop;
  perform public.set_audit_context(null, null, null);
  return v_n;
end;
$$;

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.events                enable row level security;
alter table public.event_readiness_lanes enable row level security;
alter table public.event_readiness_tasks enable row level security;
alter table public.event_registrations   enable row level security;
alter table public.event_attendance      enable row level security;

revoke all on public.events, public.event_readiness_lanes, public.event_readiness_tasks,
              public.event_registrations, public.event_attendance from anon, authenticated;
grant select on public.events, public.event_readiness_lanes, public.event_readiness_tasks,
               public.event_registrations, public.event_attendance to authenticated;
revoke all on public.event_lane_summary from anon, authenticated;
grant select on public.event_lane_summary to authenticated;

drop policy if exists "events_select_scoped" on public.events;
create policy "events_select_scoped" on public.events
  for select to authenticated using (public.has_chapter_permission('events.view', chapter_id));

drop policy if exists "event_lanes_select_scoped" on public.event_readiness_lanes;
create policy "event_lanes_select_scoped" on public.event_readiness_lanes
  for select to authenticated using (public.can_view_event(event_id));

drop policy if exists "event_tasks_select_scoped" on public.event_readiness_tasks;
create policy "event_tasks_select_scoped" on public.event_readiness_tasks
  for select to authenticated using (public.can_view_event(event_id));

drop policy if exists "event_registrations_select_scoped" on public.event_registrations;
create policy "event_registrations_select_scoped" on public.event_registrations
  for select to authenticated using (public.has_chapter_permission('registrations.view', public.event_chapter_id(event_id)));

drop policy if exists "event_attendance_select_scoped" on public.event_attendance;
create policy "event_attendance_select_scoped" on public.event_attendance
  for select to authenticated using (
    public.has_chapter_permission('registrations.view', public.event_chapter_id(event_id))
    or public.has_chapter_permission('attendance.manage', public.event_chapter_id(event_id)));

-- -----------------------------------------------------------------------------
-- Storage: private bucket for event images
--   Path: <event id>/<file name>. Staff read per events.view; visitors may read
--   images of PUBLISHED events only; writes need events.manage for the event's chapter.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('event-images', 'event-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create or replace function public.storage_can_read_event_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.events e
                  where e.id = public.try_uuid(split_part(p_name, '/', 1))
                    and (e.status = 'published' or public.has_chapter_permission('events.view', e.chapter_id)));
$$;

create or replace function public.storage_can_write_event_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.events e
                  where e.id = public.try_uuid(split_part(p_name, '/', 1))
                    and e.status <> 'archived'
                    and public.has_chapter_permission('events.manage', e.chapter_id));
$$;

drop policy if exists "event_images_read" on storage.objects;
create policy "event_images_read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'event-images' and public.storage_can_read_event_image(name));

drop policy if exists "event_images_insert" on storage.objects;
create policy "event_images_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'event-images' and public.storage_can_write_event_image(name));

drop policy if exists "event_images_update" on storage.objects;
create policy "event_images_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'event-images' and public.storage_can_write_event_image(name))
  with check (bucket_id = 'event-images' and public.storage_can_write_event_image(name));

drop policy if exists "event_images_delete" on storage.objects;
create policy "event_images_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'event-images' and public.storage_can_write_event_image(name));

-- -----------------------------------------------------------------------------
-- Function privileges
-- -----------------------------------------------------------------------------
revoke all on function public.event_save(uuid, uuid, text, text, text, text, text, text, timestamptz, timestamptz, timestamptz, integer) from public, anon;
revoke all on function public.event_set_status(uuid, text, text)        from public, anon;
revoke all on function public.event_set_image(uuid, text)               from public, anon;
revoke all on function public.event_stats(uuid)                         from public, anon;
revoke all on function public.readiness_set_lane_owner(uuid, text, uuid) from public, anon;
revoke all on function public.event_owner_candidates(uuid)              from public, anon;
revoke all on function public.readiness_task_save(uuid, uuid, text, text, text, text, date) from public, anon;
revoke all on function public.readiness_task_delete(uuid)               from public, anon;
revoke all on function public.registration_save(uuid, uuid, text, integer, text, text, text, boolean, text) from public, anon;
revoke all on function public.registration_set_status(uuid, text)       from public, anon;
revoke all on function public.registration_delete(uuid, text)           from public, anon;
revoke all on function public.attendance_record(uuid, date, jsonb)      from public, anon;
revoke all on function public.can_view_event(uuid)                      from public, anon;
grant execute on function public.event_save(uuid, uuid, text, text, text, text, text, text, timestamptz, timestamptz, timestamptz, integer) to authenticated;
grant execute on function public.event_set_status(uuid, text, text)        to authenticated;
grant execute on function public.event_set_image(uuid, text)               to authenticated;
grant execute on function public.event_stats(uuid)                         to authenticated;
grant execute on function public.readiness_set_lane_owner(uuid, text, uuid) to authenticated;
grant execute on function public.event_owner_candidates(uuid)              to authenticated;
grant execute on function public.readiness_task_save(uuid, uuid, text, text, text, text, date) to authenticated;
grant execute on function public.readiness_task_delete(uuid)               to authenticated;
grant execute on function public.registration_save(uuid, uuid, text, integer, text, text, text, boolean, text) to authenticated;
grant execute on function public.registration_set_status(uuid, text)       to authenticated;
grant execute on function public.registration_delete(uuid, text)           to authenticated;
grant execute on function public.attendance_record(uuid, date, jsonb)      to authenticated;
grant execute on function public.can_view_event(uuid)                      to authenticated;

-- Used inside policies evaluated for anon (Storage) and authenticated users.
revoke all on function public.storage_can_read_event_image(text)  from public;
revoke all on function public.storage_can_write_event_image(text) from public, anon;
grant execute on function public.storage_can_read_event_image(text)  to anon, authenticated;
grant execute on function public.storage_can_write_event_image(text) to authenticated;

-- Called inside RLS policies, so signed-in users need EXECUTE (it only returns an event's chapter id).
revoke all on function public.event_chapter_id(uuid)                    from public, anon;
grant execute on function public.event_chapter_id(uuid)                 to authenticated, service_role;

-- Internal only
revoke all on function public.app_timezone()                            from public, anon, authenticated;
revoke all on function public.events_create_lanes()                     from public, anon, authenticated, service_role;
revoke all on function public.event_registrations_enforce_capacity()   from public, anon, authenticated, service_role;

commit;
