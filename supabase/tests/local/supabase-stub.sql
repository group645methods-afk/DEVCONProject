-- =============================================================================
-- OFFLINE STAND-IN for the parts of Supabase that the Phase 1 SQL depends on.
-- Used only by run-local.mjs inside an in-process PGlite database.
-- It never touches the live project.
--
-- Reconstructed, NOT copied from production:
--   * admin_profiles columns/constraints and handle_new_admin() follow the audit
--     summary (id, full_name, email, role, status, created_at; new users get
--     role = pending, status = pending, full_name from user metadata).
--   * public.subjects is a placeholder (structure unknown) mirroring the live state
--     reported by the precheck: RLS enabled, no policies, Supabase default grants.
--   * The live-like lead_learner / pending account is seeded by run-local.mjs.
-- The real guard trigger / is_active_super_admin() / policies are loaded from
-- supabase/admin_profiles_security.sql by the runner.
-- =============================================================================

-- API roles, as in Supabase
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;

-- auth schema (only what Phase 1 uses)
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (
  instance_id        uuid,
  id                 uuid primary key,
  aud                text,
  role               text,
  email              text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  banned_until       timestamptz,
  raw_app_meta_data  jsonb,
  raw_user_meta_data jsonb,
  created_at         timestamptz,
  updated_at         timestamptz
);

-- Same definition Supabase uses.
create function auth.uid() returns uuid
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;

-- storage schema: buckets + objects with RLS, as in Supabase (policies come from the migrations)
create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (
  id text primary key, name text, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id         uuid primary key default gen_random_uuid(),
  bucket_id  text references storage.buckets (id),
  name       text not null,
  owner      uuid,
  owner_id   text,
  metadata   jsonb,
  created_at timestamptz default now(),
  unique (bucket_id, name)
);
alter table storage.objects enable row level security;
grant select on storage.buckets to anon, authenticated, service_role;
grant all on storage.objects to anon, authenticated, service_role;

-- Supabase's default privileges on the public schema
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

-- Existing table (reconstructed from the audit summary)
create table public.admin_profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  full_name  text,
  email      text,
  role       text not null default 'pending'
             check (role in ('super_admin', 'chapter_head', 'operations', 'finance',
                             'curriculum_evaluator', 'lead_learner', 'pending')),
  status     text not null default 'pending' check (status in ('pending', 'active', 'disabled')),
  created_at timestamptz not null default now()
);

-- Existing signup trigger (reconstructed from the audit summary)
create function public.handle_new_admin() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.admin_profiles (id, full_name, email, role, status)
  values (new.id, new.raw_user_meta_data ->> 'full_name', new.email, 'pending', 'pending');
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_admin();

-- Placeholder for the existing public.subjects table (structure unknown). Mirrors the
-- live state reported by the precheck: RLS enabled, no policies, Supabase default grants.
create table public.subjects (id bigint generated always as identity primary key, name text not null);
insert into public.subjects (name) values ('placeholder subject');
alter table public.subjects enable row level security;
