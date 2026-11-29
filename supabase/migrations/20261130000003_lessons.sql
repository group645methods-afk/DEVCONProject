-- =============================================================================
-- LeadCode Admin — Phase 2.3: lessons, review workflow, revisions, materials
--
-- STATUS: FOR REVIEW. Requires 20261130000002_events.sql.
-- Additive only. Creates the private Storage bucket "lesson-materials".
--
-- Workflow: draft → in_review → published → archived (→ restore to draft)
--   * lessons.create     create lessons, edit OWN drafts, submit own drafts
--   * lessons.edit_any   edit any draft / in-review lesson, manage categories
--   * lessons.review     send an in-review lesson back to draft with notes
--   * lessons.publish    approve and publish an in-review lesson
--   * lessons.archive    archive and restore
--   Published lessons are read-only; to change one, archive → restore → edit → resubmit.
--   Every content change increases the revision number and stores a snapshot.
--
-- Visibility: published lessons to anyone with lessons.view; drafts/in-review
-- only to their author and to reviewers/editors. Materials follow their lesson.
-- Visitors (anon) can read materials of PUBLISHED lessons only.
-- =============================================================================

begin;

do $$
begin
  if to_regclass('public.events') is null then
    raise exception 'Apply supabase/migrations/20261130000002_events.sql first';
  end if;
end;
$$;

insert into public.app_migrations (version, name) values ('20261130000003', 'lessons') on conflict (version) do nothing;

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table if not exists public.lesson_categories (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 2 and 80),
  description text not null default '' check (char_length(description) <= 500),
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists lesson_categories_name_lower_key on public.lesson_categories (lower(btrim(name)));

create table if not exists public.lessons (
  id           uuid primary key default gen_random_uuid(),
  category_id  uuid references public.lesson_categories (id) on delete set null,
  title        text not null check (char_length(btrim(title)) between 3 and 160),
  slug         text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  summary      text not null default '' check (char_length(summary) <= 1000),
  objectives   text[] not null default '{}' check (cardinality(objectives) <= 20),
  content      text not null default '' check (char_length(content) <= 100000),
  level        text check (level in ('beginner', 'intermediate', 'advanced')),
  audience     text not null default '' check (char_length(audience) <= 120),
  chapter_id   uuid references public.chapters (id) on delete set null, -- optional assignment
  sequence     integer not null default 0 check (sequence between 0 and 10000),
  status       text not null default 'draft' check (status in ('draft', 'in_review', 'published', 'archived')),
  revision     integer not null default 1 check (revision >= 1),
  author_id    uuid references public.admin_profiles (id) on delete set null,
  submitted_at timestamptz,
  submitted_by uuid,
  reviewed_at  timestamptz,
  reviewed_by  uuid,
  review_notes text not null default '' check (char_length(review_notes) <= 2000),
  published_at timestamptz,
  published_by uuid,
  archived_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  updated_by   uuid
);
create index if not exists lessons_status_idx   on public.lessons (status);
create index if not exists lessons_category_idx on public.lessons (category_id, sequence);
create index if not exists lessons_author_idx   on public.lessons (author_id);

create table if not exists public.lesson_revisions (
  id         bigint generated always as identity primary key,
  lesson_id  uuid not null references public.lessons (id) on delete cascade,
  revision   integer not null,
  title      text not null,
  summary    text not null,
  objectives text[] not null,
  content    text not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  unique (lesson_id, revision)
);

create table if not exists public.lesson_materials (
  id           uuid primary key default gen_random_uuid(),
  lesson_id    uuid not null references public.lessons (id) on delete cascade,
  storage_path text not null unique check (char_length(storage_path) <= 400),
  file_name    text not null check (char_length(file_name) between 1 and 200),
  mime_type    text not null check (char_length(mime_type) <= 120),
  size_bytes   bigint not null check (size_bytes >= 0),
  created_at   timestamptz not null default now(),
  uploaded_by  uuid
);
create index if not exists lesson_materials_lesson_idx on public.lesson_materials (lesson_id);

drop trigger if exists lesson_categories_set_updated_at on public.lesson_categories;
create trigger lesson_categories_set_updated_at before update on public.lesson_categories
  for each row execute function public.set_updated_at();
drop trigger if exists lessons_set_updated_at on public.lessons;
create trigger lessons_set_updated_at before update on public.lessons
  for each row execute function public.set_updated_at();

drop trigger if exists lesson_categories_audit on public.lesson_categories;
create trigger lesson_categories_audit after insert or update or delete on public.lesson_categories
  for each row execute function public.audit_row_change('lesson_category', 'id');
-- Lesson body text is kept in lesson_revisions, so the audit log records metadata only.
drop trigger if exists lessons_audit on public.lessons;
create trigger lessons_audit after insert or update or delete on public.lessons
  for each row execute function public.audit_row_change('lesson', 'id',
    'title,status,revision,category_id,level,chapter_id,sequence,author_id,reviewed_by,published_by,review_notes', 'strict');
drop trigger if exists lesson_materials_audit on public.lesson_materials;
create trigger lesson_materials_audit after insert or update or delete on public.lesson_materials
  for each row execute function public.audit_row_change('lesson_material', 'lesson_id');

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------
create or replace function public.can_view_lesson_for(p_user_id uuid, p_lesson_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.lessons l
     where l.id = p_lesson_id
       and public.has_permission_for(p_user_id, 'lessons.view')
       and (l.status = 'published'
            or l.author_id = p_user_id
            or public.has_permission_for(p_user_id, 'lessons.review')
            or public.has_permission_for(p_user_id, 'lessons.edit_any'))
  );
$$;

create or replace function public.can_view_lesson(p_lesson_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_view_lesson_for(auth.uid(), p_lesson_id);
$$;

-- Authors edit their own drafts; editors edit any draft or in-review lesson.
create or replace function public.can_edit_lesson(p_lesson_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.lessons l
     where l.id = p_lesson_id
       and ((l.status = 'draft' and l.author_id = auth.uid() and public.has_permission('lessons.create'))
            or (l.status in ('draft', 'in_review') and public.has_permission('lessons.edit_any')))
  );
$$;

create or replace function public.lesson_is_published(p_lesson_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.lessons l where l.id = p_lesson_id and l.status = 'published');
$$;

create or replace function public.lesson_snapshot(p_lesson public.lessons)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.lesson_revisions (lesson_id, revision, title, summary, objectives, content, created_by)
  values (p_lesson.id, p_lesson.revision, p_lesson.title, p_lesson.summary, p_lesson.objectives, p_lesson.content, auth.uid())
  on conflict (lesson_id, revision) do nothing;
$$;

-- -----------------------------------------------------------------------------
-- RPCs: categories
-- -----------------------------------------------------------------------------
create or replace function public.lesson_category_save(
  p_id uuid, p_name text, p_description text default '', p_sort_order integer default 0, p_is_active boolean default true)
returns public.lesson_categories
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := public.require_permission('lessons.edit_any');
  v_name   text := btrim(coalesce(p_name, ''));
  v_result public.lesson_categories;
begin
  if exists (select 1 from public.lesson_categories c where lower(btrim(c.name)) = lower(v_name) and c.id is distinct from p_id) then
    raise exception 'A category named "%" already exists', v_name using errcode = '23505';
  end if;
  if p_id is null then
    insert into public.lesson_categories (name, description, sort_order, is_active)
    values (v_name, btrim(coalesce(p_description, '')), coalesce(p_sort_order, 0), coalesce(p_is_active, true))
    returning * into v_result;
  else
    update public.lesson_categories
       set name = v_name, description = btrim(coalesce(p_description, '')),
           sort_order = coalesce(p_sort_order, 0), is_active = coalesce(p_is_active, true)
     where id = p_id
    returning * into v_result;
    if v_result.id is null then
      raise exception 'Category not found' using errcode = 'P0002';
    end if;
  end if;
  return v_result;
end;
$$;

-- -----------------------------------------------------------------------------
-- RPCs: lessons
-- -----------------------------------------------------------------------------
create or replace function public.lesson_save(
  p_id          uuid,
  p_title       text,
  p_summary     text default '',
  p_objectives  text[] default '{}',
  p_content     text default '',
  p_category_id uuid default null,
  p_level       text default null,
  p_audience    text default '',
  p_chapter_id  uuid default null,
  p_sequence    integer default 0
)
returns public.lessons
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor      uuid := auth.uid();
  v_title      text := btrim(coalesce(p_title, ''));
  v_objectives text[];
  v_old        public.lessons;
  v_result     public.lessons;
begin
  if char_length(v_title) not between 3 and 160 then
    raise exception 'Title must be 3–160 characters' using errcode = '22023';
  end if;
  select coalesce(array_agg(btrim(o) order by ord), '{}') into v_objectives
    from unnest(coalesce(p_objectives, '{}')) with ordinality as t(o, ord)
   where btrim(o) <> '';
  if exists (select 1 from unnest(v_objectives) o where char_length(o) > 300) then
    raise exception 'Each learning objective must be at most 300 characters' using errcode = '22023';
  end if;
  if p_category_id is not null and not exists (select 1 from public.lesson_categories c where c.id = p_category_id) then
    raise exception 'Category not found' using errcode = '22023';
  end if;
  if p_chapter_id is not null and not exists (select 1 from public.chapters c where c.id = p_chapter_id) then
    raise exception 'Chapter not found' using errcode = '22023';
  end if;

  if p_id is null then
    perform public.require_permission('lessons.create');
    perform public.set_audit_context('lesson.created', null);
    insert into public.lessons (title, slug, summary, objectives, content, category_id, level, audience, chapter_id,
                                sequence, author_id, updated_by)
    values (v_title, public.unique_slug('public.lessons', v_title), btrim(coalesce(p_summary, '')), v_objectives,
            coalesce(p_content, ''), p_category_id, nullif(p_level, ''), btrim(coalesce(p_audience, '')), p_chapter_id,
            coalesce(p_sequence, 0), v_actor, v_actor)
    returning * into v_result;
  else
    select * into v_old from public.lessons where id = p_id for update;
    if not found then
      raise exception 'Lesson not found' using errcode = 'P0002';
    end if;
    if not public.can_edit_lesson(p_id) then
      raise exception 'You cannot edit this lesson in its current status (%)', v_old.status using errcode = '42501';
    end if;
    perform public.set_audit_context('lesson.updated', null);
    update public.lessons
       set title = v_title, summary = btrim(coalesce(p_summary, '')), objectives = v_objectives,
           content = coalesce(p_content, ''), category_id = p_category_id, level = nullif(p_level, ''),
           audience = btrim(coalesce(p_audience, '')), chapter_id = p_chapter_id, sequence = coalesce(p_sequence, 0),
           updated_by = v_actor,
           revision = case when (v_title, btrim(coalesce(p_summary, '')), v_objectives, coalesce(p_content, ''))
                                is distinct from (v_old.title, v_old.summary, v_old.objectives, v_old.content)
                           then v_old.revision + 1 else v_old.revision end
     where id = p_id
    returning * into v_result;
  end if;
  perform public.lesson_snapshot(v_result);
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- Workflow transitions in one function so every rule sits in one place.
--   submit          draft → in_review          author (lessons.create) or lessons.edit_any
--   request_changes in_review → draft          lessons.review (notes required)
--   publish         in_review → published      lessons.publish
--   archive         draft|in_review|published → archived   lessons.archive
--   restore         archived → draft           lessons.archive
create or replace function public.lesson_transition(p_id uuid, p_action text, p_notes text default null)
returns public.lessons
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  uuid := auth.uid();
  v_notes  text := btrim(coalesce(p_notes, ''));
  v_l      public.lessons;
  v_result public.lessons;
begin
  if v_actor is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  select * into v_l from public.lessons where id = p_id for update;
  if not found or not public.can_view_lesson(p_id) then
    raise exception 'Lesson not found' using errcode = 'P0002';
  end if;
  if char_length(v_notes) > 2000 then
    raise exception 'Notes are too long (max 2000 characters)' using errcode = '22023';
  end if;

  if p_action = 'submit' then
    if v_l.status <> 'draft' then
      raise exception 'Only drafts can be submitted for review' using errcode = '22023';
    end if;
    if not ((v_l.author_id = v_actor and public.has_permission('lessons.create')) or public.has_permission('lessons.edit_any')) then
      raise exception 'Only the author or a curriculum editor can submit this lesson' using errcode = '42501';
    end if;
    if btrim(v_l.content) = '' or cardinality(v_l.objectives) = 0 then
      raise exception 'Add content and at least one learning objective before submitting' using errcode = '22023';
    end if;
    perform public.set_audit_context('lesson.submitted', nullif(v_notes, ''));
    update public.lessons set status = 'in_review', submitted_at = now(), submitted_by = v_actor where id = p_id
    returning * into v_result;

  elsif p_action = 'request_changes' then
    perform public.require_permission('lessons.review');
    if v_l.status <> 'in_review' then
      raise exception 'Only lessons in review can be sent back' using errcode = '22023';
    end if;
    if char_length(v_notes) < 3 then
      raise exception 'Explain what needs to change (at least 3 characters)' using errcode = '22023';
    end if;
    perform public.set_audit_context('lesson.changes_requested', v_notes);
    update public.lessons set status = 'draft', reviewed_at = now(), reviewed_by = v_actor, review_notes = v_notes
     where id = p_id returning * into v_result;

  elsif p_action = 'publish' then
    perform public.require_permission('lessons.publish');
    if v_l.status <> 'in_review' then
      raise exception 'Only lessons in review can be approved and published' using errcode = '22023';
    end if;
    perform public.set_audit_context('lesson.published', nullif(v_notes, ''));
    update public.lessons
       set status = 'published', reviewed_at = now(), reviewed_by = v_actor, review_notes = v_notes,
           published_at = now(), published_by = v_actor
     where id = p_id returning * into v_result;

  elsif p_action = 'archive' then
    perform public.require_permission('lessons.archive');
    if v_l.status = 'archived' then
      raise exception 'Lesson is already archived' using errcode = '22023';
    end if;
    perform public.set_audit_context('lesson.archived', nullif(v_notes, ''));
    update public.lessons set status = 'archived', archived_at = now() where id = p_id returning * into v_result;

  elsif p_action = 'restore' then
    perform public.require_permission('lessons.archive');
    if v_l.status <> 'archived' then
      raise exception 'Only archived lessons can be restored' using errcode = '22023';
    end if;
    perform public.set_audit_context('lesson.restored', nullif(v_notes, ''));
    update public.lessons set status = 'draft', archived_at = null where id = p_id returning * into v_result;

  else
    raise exception 'Invalid action: %', p_action using errcode = '22023';
  end if;

  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- Delete a draft that was never published. Materials must be removed first
-- (their Storage files are deleted by the client, which Storage policies allow).
create or replace function public.lesson_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_l public.lessons;
begin
  select * into v_l from public.lessons where id = p_id for update;
  if not found or not public.can_edit_lesson(p_id) then
    raise exception 'Lesson not found or you cannot delete it' using errcode = '42501';
  end if;
  if v_l.status <> 'draft' or v_l.published_at is not null then
    raise exception 'Only drafts that were never published can be deleted. Archive it instead.' using errcode = '22023';
  end if;
  if exists (select 1 from public.lesson_materials m where m.lesson_id = p_id) then
    raise exception 'Remove the lesson''s materials first' using errcode = '22023';
  end if;
  perform public.set_audit_context('lesson.deleted', null);
  delete from public.lessons where id = p_id;
  perform public.set_audit_context(null, null, null);
end;
$$;

-- Register an uploaded file (lesson-materials/<lesson id>/<file>) as a lesson material.
create or replace function public.lesson_add_material(
  p_lesson_id uuid, p_storage_path text, p_file_name text, p_mime_type text, p_size_bytes bigint)
returns public.lesson_materials
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max_mb integer := coalesce((select (s.value #>> '{}')::integer from public.system_settings s
                                 where s.key = 'lesson_material_max_mb'), 25);
  v_result public.lesson_materials;
begin
  if not public.can_edit_lesson(p_lesson_id) then
    raise exception 'You cannot add materials to this lesson in its current status' using errcode = '42501';
  end if;
  if split_part(p_storage_path, '/', 1) <> p_lesson_id::text then
    raise exception 'Materials must be stored under the lesson''s folder' using errcode = '22023';
  end if;
  if p_size_bytes > v_max_mb::bigint * 1024 * 1024 then
    raise exception 'Files must be at most % MB', v_max_mb using errcode = '22023';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'lesson-materials' and o.name = p_storage_path) then
    raise exception 'File not found in storage. Upload it first.' using errcode = 'P0002';
  end if;
  perform public.set_audit_context('lesson.material_added', null);
  insert into public.lesson_materials (lesson_id, storage_path, file_name, mime_type, size_bytes, uploaded_by)
  values (p_lesson_id, p_storage_path, btrim(p_file_name), p_mime_type, p_size_bytes, auth.uid())
  returning * into v_result;
  perform public.set_audit_context(null, null, null);
  return v_result;
end;
$$;

-- Returns the storage path so the client can delete the file.
create or replace function public.lesson_remove_material(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.lesson_materials;
begin
  select * into v_m from public.lesson_materials where id = p_id;
  if not found or not public.can_edit_lesson(v_m.lesson_id) then
    raise exception 'Material not found or you cannot remove it' using errcode = '42501';
  end if;
  perform public.set_audit_context('lesson.material_removed', null);
  delete from public.lesson_materials where id = p_id;
  perform public.set_audit_context(null, null, null);
  return v_m.storage_path;
end;
$$;

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.lesson_categories enable row level security;
alter table public.lessons           enable row level security;
alter table public.lesson_revisions  enable row level security;
alter table public.lesson_materials  enable row level security;

revoke all on public.lesson_categories, public.lessons, public.lesson_revisions, public.lesson_materials from anon, authenticated;
grant select on public.lesson_categories, public.lessons, public.lesson_revisions, public.lesson_materials to authenticated;

drop policy if exists "lesson_categories_select" on public.lesson_categories;
create policy "lesson_categories_select" on public.lesson_categories
  for select to authenticated using (public.has_permission('lessons.view'));

drop policy if exists "lessons_select_visible" on public.lessons;
create policy "lessons_select_visible" on public.lessons
  for select to authenticated using (
    public.has_permission('lessons.view')
    and (status = 'published' or author_id = auth.uid()
         or public.has_permission('lessons.review') or public.has_permission('lessons.edit_any')));

drop policy if exists "lesson_revisions_select_visible" on public.lesson_revisions;
create policy "lesson_revisions_select_visible" on public.lesson_revisions
  for select to authenticated using (public.can_view_lesson(lesson_id));

drop policy if exists "lesson_materials_select_visible" on public.lesson_materials;
create policy "lesson_materials_select_visible" on public.lesson_materials
  for select to authenticated using (public.can_view_lesson(lesson_id));

-- -----------------------------------------------------------------------------
-- Storage: private bucket for lesson materials. Path: <lesson id>/<file name>
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lesson-materials', 'lesson-materials', false, 26214400, array[
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain', 'text/markdown', 'application/zip',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do nothing;

create or replace function public.storage_can_read_lesson_material(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.lesson_is_published(public.try_uuid(split_part(p_name, '/', 1)))
      or (auth.uid() is not null and public.can_view_lesson(public.try_uuid(split_part(p_name, '/', 1))));
$$;

create or replace function public.storage_can_write_lesson_material(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_edit_lesson(public.try_uuid(split_part(p_name, '/', 1)));
$$;

drop policy if exists "lesson_materials_read" on storage.objects;
create policy "lesson_materials_read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'lesson-materials' and public.storage_can_read_lesson_material(name));

drop policy if exists "lesson_materials_insert" on storage.objects;
create policy "lesson_materials_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'lesson-materials' and public.storage_can_write_lesson_material(name));

drop policy if exists "lesson_materials_update" on storage.objects;
create policy "lesson_materials_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'lesson-materials' and public.storage_can_write_lesson_material(name))
  with check (bucket_id = 'lesson-materials' and public.storage_can_write_lesson_material(name));

drop policy if exists "lesson_materials_delete" on storage.objects;
create policy "lesson_materials_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'lesson-materials' and public.storage_can_write_lesson_material(name));

-- -----------------------------------------------------------------------------
-- Function privileges
-- -----------------------------------------------------------------------------
revoke all on function public.lesson_category_save(uuid, text, text, integer, boolean) from public, anon;
revoke all on function public.lesson_save(uuid, text, text, text[], text, uuid, text, text, uuid, integer) from public, anon;
revoke all on function public.lesson_transition(uuid, text, text)   from public, anon;
revoke all on function public.lesson_delete(uuid)                    from public, anon;
revoke all on function public.lesson_add_material(uuid, text, text, text, bigint) from public, anon;
revoke all on function public.lesson_remove_material(uuid)           from public, anon;
revoke all on function public.can_view_lesson(uuid)                  from public, anon;
revoke all on function public.can_edit_lesson(uuid)                  from public, anon;
grant execute on function public.lesson_category_save(uuid, text, text, integer, boolean) to authenticated;
grant execute on function public.lesson_save(uuid, text, text, text[], text, uuid, text, text, uuid, integer) to authenticated;
grant execute on function public.lesson_transition(uuid, text, text)   to authenticated;
grant execute on function public.lesson_delete(uuid)                    to authenticated;
grant execute on function public.lesson_add_material(uuid, text, text, text, bigint) to authenticated;
grant execute on function public.lesson_remove_material(uuid)           to authenticated;
grant execute on function public.can_view_lesson(uuid)                  to authenticated;
grant execute on function public.can_edit_lesson(uuid)                  to authenticated;

revoke all on function public.storage_can_read_lesson_material(text)  from public;
revoke all on function public.storage_can_write_lesson_material(text) from public, anon;
grant execute on function public.storage_can_read_lesson_material(text)  to anon, authenticated;
grant execute on function public.storage_can_write_lesson_material(text) to authenticated;

revoke all on function public.can_view_lesson_for(uuid, uuid)  from public, anon, authenticated;
grant execute on function public.can_view_lesson_for(uuid, uuid) to service_role;
revoke all on function public.lesson_is_published(uuid)        from public, anon, authenticated;
revoke all on function public.lesson_snapshot(public.lessons)  from public, anon, authenticated, service_role;

commit;
