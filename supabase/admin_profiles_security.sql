-- =============================================================================
-- LeadCode Admin — Row Level Security for public.admin_profiles
--
-- Run once in Supabase → SQL Editor. Review before running.
-- This does NOT recreate or alter the admin_profiles table or the sign-up
-- trigger that creates profiles. It is safe to re-run (drops and recreates only
-- the objects defined here). Everything runs in one transaction, so a failure
-- leaves the existing policies untouched.
--
-- Rules enforced by the DATABASE (the frontend only mirrors them):
--   * Signed-in users can read their own profile.
--   * Active super_admins can read every profile.
--   * Only active super_admins can update profiles, and never their own row.
--   * role/status can only change through an active super_admin acting on
--     someone else; id, email and created_at never change from the client.
--   * No client inserts or deletes: rows come only from the sign-up trigger.
--
-- Hardening: SECURITY DEFINER functions use an empty search_path and every
-- object reference is schema-qualified, so they cannot be hijacked by objects
-- created in other schemas.
-- =============================================================================

begin;

alter table public.admin_profiles enable row level security;

-- ---- Helper: is the caller an active super admin? -------------------------------
-- SECURITY DEFINER so it can read admin_profiles without recursing into RLS.

create or replace function public.is_active_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_profiles
    where public.admin_profiles.id = auth.uid()
      and public.admin_profiles.role = 'super_admin'
      and public.admin_profiles.status = 'active'
  );
$$;

-- Policies are evaluated as the querying user, so `authenticated` must keep EXECUTE.
revoke all on function public.is_active_super_admin() from public, anon;
grant execute on function public.is_active_super_admin() to authenticated;

-- ---- Policies ------------------------------------------------------------------

-- Replaced by "admin_profiles_select_own" below (same rule: id = auth.uid()).
drop policy if exists "Users can view their own profile" on public.admin_profiles;

drop policy if exists "admin_profiles_select_own" on public.admin_profiles;
create policy "admin_profiles_select_own"
  on public.admin_profiles for select
  to authenticated
  using (id = auth.uid());

drop policy if exists "admin_profiles_select_super_admin" on public.admin_profiles;
create policy "admin_profiles_select_super_admin"
  on public.admin_profiles for select
  to authenticated
  using (public.is_active_super_admin());

drop policy if exists "admin_profiles_update_super_admin" on public.admin_profiles;
create policy "admin_profiles_update_super_admin"
  on public.admin_profiles for update
  to authenticated
  using (public.is_active_super_admin() and id <> auth.uid())
  with check (public.is_active_super_admin() and id <> auth.uid());

-- No insert / delete policies on purpose.

-- ---- Column guard (defence in depth, applies even if other policies exist) ------

create or replace function public.guard_admin_profile_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- No JWT user (SQL Editor, service role, Supabase Auth internals): allow.
  if auth.uid() is null then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.email is distinct from old.email
     or new.created_at is distinct from old.created_at then
    raise exception 'id, email and created_at cannot be changed'
      using errcode = '42501';
  end if;

  if (new.role is distinct from old.role or new.status is distinct from old.status)
     and (old.id = auth.uid() or not public.is_active_super_admin()) then
    raise exception 'Only an active super admin can change another account''s role or status'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

-- Only the trigger may run this. EXECUTE is checked when a trigger is created, not
-- when it fires, so revoking it does not stop the trigger below from working.
revoke all on function public.guard_admin_profile_update() from public, anon, authenticated;

drop trigger if exists guard_admin_profile_update on public.admin_profiles;
create trigger guard_admin_profile_update
  before update on public.admin_profiles
  for each row execute function public.guard_admin_profile_update();

commit;

-- ---- Bootstrap the first Super Admin (run separately, edit the email) -----------
-- The SQL Editor has no JWT user, so the guard above allows this:
--
-- update public.admin_profiles
--   set role = 'super_admin', status = 'active'
--   where email = 'you@example.com';
